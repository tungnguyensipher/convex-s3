import { useMutation } from "convex/react";
import { useCallback } from "react";
import { ClientApi } from "../client";

/**
 * A hook that allows you to upload a file to object storage (R2 or S3).
 *
 * This hook can be used as is, or copied into your own code for customization
 * and tighter control.
 *
 * @param api - The client API object from the object storage component, including at least
 * `generateUploadUrl` and `syncMetadata`.
 * @returns A function that uploads a file to object storage.
 */
export function useUploadFile(
  api: Pick<ClientApi, "generateUploadUrl" | "syncMetadata">
) {
  const generateUploadUrl = useMutation(api.generateUploadUrl);
  const syncMetadata = useMutation(api.syncMetadata);

  return useCallback(
    async (file: File) => {
      const { url, key } = await generateUploadUrl();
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
      await syncMetadata({ key });
      return key;
    },
    [generateUploadUrl, syncMetadata]
  );
}
