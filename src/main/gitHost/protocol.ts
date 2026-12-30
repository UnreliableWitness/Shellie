import type { FromHost, ToHost } from '../programHost/protocol';
import type { GitJob } from '../services/gitRun';

/** The messages between main and the git host, a utility process that starts git (programHost/protocol.ts). */
export type ToGitHost = ToHost<GitJob>;
export type FromGitHost = FromHost<string>;
