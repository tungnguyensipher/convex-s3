import { ClientApi } from "../client";
import { useConvexClient } from "convex-svelte";

/**
 * A hook that allows you to upload a file to object storage (R2 or S3).
 *
 * @param api - The client API object from the object storage component, including at least
 * `generateUploadUrl` and `syncMetadata`.
 * @returns A function that uploads a file to object storage.
 */
export function useUploadFile(
  api: Pick<ClientApi, "generateUploadUrl" | "syncMetadata">
) {
  const client = useConvexClient();

  return async (file: File) => {
    const { url, key } = await client.mutation(api.generateUploadUrl, {});
    try {
      const result = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!result.ok) {
        throw new Error(`Failed to upload file: ${result.statusText}`);
      }
    } catch (error) {
      throw new Error(`Failed to upload file: ${error}`);
    }
    await client.mutation(api.syncMetadata, { key });
    return key;
  };
}
