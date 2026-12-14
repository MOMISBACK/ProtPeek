// SPDX-License-Identifier: MPL-2.0

/** A displayed author ID is sufficient unless several polymers share it. */
export type ChainTarget = string | { authId: string; labelId: string };

export function chainTargetKey(chain: ChainTarget): string {
  return typeof chain === 'string' ? chain : `${chain.authId}\0${chain.labelId}`;
}

export function chainTargetName(chain: ChainTarget): string {
  return typeof chain === 'string' ? chain : `${chain.authId} (label ${chain.labelId})`;
}
