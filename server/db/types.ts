// Stored-record types live in shared/contracts so shared code can use them without importing the server.
// This re-export keeps existing server importers working.
export type * from "@/shared/contracts/store-types";
