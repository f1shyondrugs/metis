import { fstatSync, read } from "node:fs";
import { promisify } from "node:util";
import { appendUpload, completeUpload, createUpload, deleteUpload, completedUploadPath } from "./file-upload-store";

// The native launcher supplies a pinned regular file from this browser's *own*
// output exchange. No caller path or browser-provided path is opened here.
const readChunk = promisify(read);
export async function retainBrowserDownload(owner: string, fd: number, filename: string) {
  const size = fstatSync(fd).size;
  const upload = createUpload(owner,{name:filename,mimeType:"application/octet-stream",size});
  try {
    const buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, size));
    let offset = 0;
    while (offset < size) {
      const n = Math.min(buffer.length, size - offset);
      const {bytesRead} = await readChunk(fd, buffer, 0, n, offset);
      if (!bytesRead) throw Error("Incomplete browser download.");
      await appendUpload(owner, upload.id, offset, new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(buffer.subarray(0,bytesRead)); controller.close(); }
      }));
      offset += bytesRead;
    }
    if (fstatSync(fd).size !== size) throw Error("Download changed during transfer.");
    const file = completeUpload(owner,upload.id);
    return {downloadId:file.id,downloadFilename:file.name,downloadPath:completedUploadPath(owner,file.id),
      downloadUrl:"/api/file-uploads/"+encodeURIComponent(file.id)+"/file",downloadBytes:file.size};
  } catch (e) { await deleteUpload(owner,upload.id).catch(()=>{}); throw e; }
}
