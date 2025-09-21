import { GenericValidator, Infer, v } from "convex/values";
import { S3Client } from "@aws-sdk/client-s3";
import { Doc, TableNames } from "./component/_generated/dataModel";

export const vObjectStorageConfig = v.object({
  provider: v.union(v.literal("r2"), v.literal("s3")),
  bucket: v.string(),
  accessKeyId: v.string(),
  secretAccessKey: v.string(),
  region: v.string(),
  endpoint: v.optional(v.string()),
});

export type ObjectStorageConfig = Infer<typeof vObjectStorageConfig>;

export type ObjectStorageProvider = ObjectStorageConfig["provider"];

export const createObjectStorageClient = (config: ObjectStorageConfig) => {
  const baseConfig = {
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  };

  switch (config.provider) {
    case "r2":
      return new S3Client({
        ...baseConfig,
        region: "auto",
        endpoint: config.endpoint,
      });

    case "s3":
      return new S3Client({
        ...baseConfig,
        region: config.region,
        ...(config.endpoint && { endpoint: config.endpoint }),
      });

    default:
      throw new Error(
        `Unsupported provider: ${(config as { provider: unknown }).provider}`
      );
  }
};

export const withoutSystemFields = <T extends Doc<TableNames>>(fields: T) => {
  const { _id, _creationTime, ...rest } = fields;
  return rest;
};

export const paginationReturnValidator = (docValidator: GenericValidator) =>
  v.object({
    page: v.array(docValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    splitCursor: v.optional(v.union(v.null(), v.string())),
    pageStatus: v.optional(
      v.union(
        v.null(),
        v.literal("SplitRecommended"),
        v.literal("SplitRequired")
      )
    ),
  });
