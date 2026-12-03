"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { DocumentConversionDialog, openConvertedDocument } from "@/features/workspace/document-conversion";
import { toast } from "sonner";


type ShellDocumentConversionProps = {
  documentConversion: { source: import("@/shared/contracts/document-conversion-types").ConversionSource; target: import("@/shared/contracts/document-conversion-types").DocumentKind; } | null;
  setDocumentConversion: React.Dispatch<React.SetStateAction<{ source: import("@/shared/contracts/document-conversion-types").ConversionSource; target: import("@/shared/contracts/document-conversion-types").DocumentKind; } | null>>;
  activeChatIdRef: React.RefObject<string | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
};

export function ShellDocumentConversion({ documentConversion, setDocumentConversion, activeChatIdRef, stateRef, chatCacheRef }: ShellDocumentConversionProps) {
  return (
    <>
      {documentConversion?<DocumentConversionDialog key={documentConversion.source.id+":"+documentConversion.target} {...documentConversion}
        onClose={()=>setDocumentConversion(null)}
        prepare={async()=>{
          const source=documentConversion.source;
          if(activeChatIdRef.current!==source.chatId)return source;
          const latest=stateRef.current.workspaces.find(w=>w.id===source.id);
          if(!latest)throw new Error("Source workspace is no longer available.");
          return {...source,version:latest.version||1,title:latest.name,content:latest.content};
        }}
        onConverted={result=>{
          chatCacheRef.current.delete(documentConversion.source.chatId!);
          if(activeChatIdRef.current===documentConversion.source.chatId)openConvertedDocument(result);
          toast.success("Converted copy created");
        }}/> : null}
    </>
  );
}
