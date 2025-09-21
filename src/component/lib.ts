import { action, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import schema from "./schema";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  createObjectStorageClient,
  paginationReturnValidator,
  vObjectStorageConfig,
  withoutSystemFields,
} from "../shared";
import { api, components } from "./_generated/api";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { asyncMap } from "convex-helpers";
import { paginator } from "convex-helpers/server/pagination";
import { ActionRetrier } from "@convex-dev/action-retrier";
import { ObjectStorageCallbacks } from "../client";
import { ObjectStorageConfig } from "../shared";

const DEFAULT_LIST_LIMIT = 100;
const retrier = new ActionRetrier(components.actionRetrier);

const generateObjectUrl = (
  config: ObjectStorageConfig,
  key: string
): string => {
  if (config.provider === "r2") {
    const accountId = /\/{2}([^/.]+)\./.exec(config.endpoint!)?.[1] ?? "";
    return `https://dash.cloudflare.com/${accountId}/r2/default/buckets/${config.bucket}/objects/${key}/details`;
  } else {
    return `https://${config.bucket}.console.aws.amazon.com/s3/object/${config.bucket}?prefix=${key}`;
  }
};

const generateBucketLink = (
  config: ObjectStorageConfig,
  objectLink: string
): string => {
  if (config.provider === "r2") {
    return objectLink.replace(/\/objects\/.*\/details$/, "");
  } else {
    return `https://${config.region}.console.aws.amazon.com/s3/buckets/${config.bucket}?region=${config.region}&tab=objects`;
  }
};

const getUrl = async (client: S3Client, bucket: string, key: string) => {
  return await getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: bucket, Key: key })
  );
};

export const store = action({
  args: {
    ...vObjectStorageConfig.fields,
    url: v.string(),
  },
  handler: async (_ctx, args) => {
    const client = createObjectStorageClient(args);
    const response = await fetch(args.url);
    const blob = await response.blob();
    const key = crypto.randomUUID();
    const command = new PutObjectCommand({
      Bucket: args.bucket,
      Key: key,
      Body: blob,
      ContentType: response.headers.get("Content-Type") ?? undefined,
    });
    await client.send(command);
    return key;
  },
});

export const getMetadata = query({
  args: {
    key: v.string(),
    ...vObjectStorageConfig.fields,
  },
  returns: v.union(
    v.object({
      ...schema.tables.metadata.validator.fields,
      url: v.string(),
      bucketLink: v.string(),
    }),
    v.null()
  ),
  handler: async (ctx, args) => {
    const { key, ...config } = args;
    const client = createObjectStorageClient(config);
    const metadata = await ctx.db
      .query("metadata")
      .withIndex("bucket_key", (q) =>
        q.eq("bucket", args.bucket).eq("key", args.key)
      )
      .unique();
    if (!metadata) {
      return null;
    }
    return {
      ...withoutSystemFields(metadata),
      url: await getUrl(client, config.bucket, key),
      bucketLink: generateBucketLink(config, metadata.link),
    };
  },
});

export const listMetadata = query({
  args: {
    limit: v.optional(v.number()),
    cursor: v.optional(v.string()),
    ...vObjectStorageConfig.fields,
  },
  returns: paginationReturnValidator(
    v.object({
      ...schema.tables.metadata.validator.fields,
      url: v.string(),
      bucketLink: v.string(),
    })
  ),
  handler: async (ctx, args) => {
    const { limit, cursor, ...config } = args;
    const client = createObjectStorageClient(config);
    const results = await paginator(ctx.db, schema)
      .query("metadata")
      .withIndex("bucket", (q) => q.eq("bucket", config.bucket))
      .paginate({
        numItems: limit ?? DEFAULT_LIST_LIMIT,
        cursor: cursor ?? null,
      });
    return {
      ...results,
      page: await asyncMap(results.page, async (doc) => ({
        ...withoutSystemFields(doc),
        url: await getUrl(client, config.bucket, doc.key),
        bucketLink: generateBucketLink(config, doc.link),
      })),
    };
  },
});

export const upsertMetadata = mutation({
  args: schema.tables.metadata.validator.fields,
  returns: v.object({
    isNew: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const existingMetadata = await ctx.db
      .query("metadata")
      .withIndex("bucket_key", (q) =>
        q.eq("bucket", args.bucket).eq("key", args.key)
      )
      .unique();
    if (existingMetadata) {
      await ctx.db.patch(existingMetadata._id, {
        contentType: args.contentType,
        size: args.size,
        sha256: args.sha256,
        lastModified: args.lastModified,
        link: args.link,
      });
      return { isNew: false };
    }
    await ctx.db.insert("metadata", {
      key: args.key,
      contentType: args.contentType,
      size: args.size,
      sha256: args.sha256,
      bucket: args.bucket,
      lastModified: args.lastModified,
      link: args.link,
    });
    return { isNew: true };
  },
});

export const syncMetadata = action({
  args: {
    key: v.string(),
    onComplete: v.optional(v.string()),
    ...vObjectStorageConfig.fields,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { key, ...config } = args;
    const client = createObjectStorageClient(config);
    const command = new HeadObjectCommand({
      Bucket: config.bucket,
      Key: key,
    });
    const response = await client.send(command);

    const link = generateObjectUrl(config, key);
    const { isNew } = await ctx.runMutation(api.lib.upsertMetadata, {
      key,
      lastModified: response.LastModified?.toISOString() ?? "",
      contentType: response.ContentType,
      size: response.ContentLength,
      sha256: response.ChecksumSHA256,
      bucket: config.bucket,
      link,
    });
    const onComplete =
      args.onComplete as ObjectStorageCallbacks["onSyncMetadata"];
    if (onComplete) {
      await ctx.runMutation(onComplete, {
        key,
        bucket: config.bucket,
        isNew,
      });
    }
  },
});

export const deleteMetadata = mutation({
  args: {
    key: v.string(),
    bucket: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const metadata = await ctx.db
      .query("metadata")
      .withIndex("bucket_key", (q) =>
        q.eq("bucket", args.bucket).eq("key", args.key)
      )
      .unique();
    if (metadata) {
      await ctx.db.delete(metadata._id);
    }
  },
});

export const deleteR2Object = action({
  args: {
    key: v.string(),
    ...vObjectStorageConfig.fields,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { key, ...config } = args;
    const client = createObjectStorageClient(config);
    await client.send(
      new DeleteObjectCommand({ Bucket: config.bucket, Key: key })
    );
  },
});

export const deleteObject = mutation({
  args: {
    key: v.string(),
    ...vObjectStorageConfig.fields,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const metadata = await ctx.db
      .query("metadata")
      .withIndex("bucket_key", (q) =>
        q.eq("bucket", args.bucket).eq("key", args.key)
      )
      .unique();
    if (metadata) {
      await ctx.db.delete(metadata._id);
    }
    await retrier.run(ctx, api.lib.deleteR2Object, args);
  },
});
