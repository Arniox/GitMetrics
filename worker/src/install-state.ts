export type PendingInstall = {
  repository: string;
  messageId?: string;
  webhookHash?: string;
  dashboardId?: string;
  operation?: 'move';
  target?: string;
  destinationSecret?: string;
  secretWritten?: boolean;
};

// Bind saved placeholders to the originating webhook and repository; never infer
// that an existing GitHub secret belongs to the current session.
export function selectPending(
  pending: PendingInstall | undefined,
  repository: string,
  webhookHash: string,
  requestedId?: string,
): PendingInstall {
  if (pending?.operation)
    throw Error('A dashboard move is pending; finish it before creating another dashboard');
  if (pending?.messageId) {
    if (
      pending.repository.toLowerCase() !== repository.toLowerCase() ||
      pending.webhookHash !== webhookHash
    )
      throw Error(
        'A partial installation exists for a different repository or Discord webhook. Resolve it before starting another.',
      );
    if (requestedId && requestedId !== pending.messageId)
      throw Error(
        'A different dashboard message is already pending. Resolve the partial installation first.',
      );
    return pending;
  }
  return { repository, webhookHash, ...(requestedId ? { messageId: requestedId } : {}) };
}

export function assertResourcesAvailable(workflowStatus: number, secretStatus: number): void {
  if (workflowStatus !== 404 || secretStatus !== 404)
    throw Error(
      'Existing workflow or webhook secret found, or permissions insufficient; no overwrite attempted. Inspect the repository before retrying.',
    );
}
