/**
 * Reads what `aws ecr batch-delete-image` answered. The call returns HTTP 200 and exits 0 even
 * when it deleted nothing, reporting each image it could not delete in `failures`, so the exit
 * status alone cannot say whether cleanup worked (PR #125 review, finding 15). Only the failure
 * codes are reported: the reason and image ID can carry the repository or account, and the
 * message reaches a public log.
 */

const CODE = /^[A-Za-z]{1,64}$/;

/** The image was already gone, which is what cleanup wanted. */
const ALREADY_GONE = 'ImageNotFound';

export interface ImageDeletionCheck {
  ok: boolean;
  failures: { code: string; count: number }[];
  message: string;
}

function codeOf(failure: unknown): string {
  const code =
    typeof failure === 'object' && failure !== null
      ? (failure as { failureCode?: unknown }).failureCode
      : undefined;
  return typeof code === 'string' && CODE.test(code) ? code : 'unrecognised';
}

export function checkImageDeletion(response: unknown): ImageDeletionCheck {
  const failures =
    typeof response === 'object' && response !== null && !Array.isArray(response)
      ? ((response as { failures?: unknown }).failures ?? [])
      : undefined;
  if (!Array.isArray(failures)) throw new Error('The delete response could not be read');

  const counts = new Map<string, number>();
  for (const failure of failures) {
    const code = codeOf(failure);
    if (code !== ALREADY_GONE) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const named = [...counts]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => a.code.localeCompare(b.code));
  const total = named.reduce((sum, { count }) => sum + count, 0);
  if (total === 0) return { ok: true, failures: [], message: 'Every image was deleted.' };

  const list = named.map(({ code, count }) => `${code} (${count})`).join(', ');
  return {
    ok: false,
    failures: named,
    message: `Cleanup could not delete ${total} image${total === 1 ? '' : 's'}: ${list}.`,
  };
}
