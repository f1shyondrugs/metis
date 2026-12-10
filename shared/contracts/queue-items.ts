export type QueuePayloadItem<Reference, Attachment> = {
  id: string;
  text: string;
  assistantDeviceId?: string;
  uploadIds?: string[];
  referenceText?: string;
  references?: Reference[];
  attachments?: Attachment[];
};

export type ClientQueueItem<Reference, Attachment, LocalFile> =
  Omit<QueuePayloadItem<Reference, Attachment>, "attachments"> & {
    storedAttachments?: Attachment[];
    files: LocalFile[];
  };
