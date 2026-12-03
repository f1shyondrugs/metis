import type { FileIORequest } from "./file-sync-server";
export function buildFileIOProgram(input: FileIORequest & { osPermissions?: boolean }): string;
