import type { Found } from '../../../shared/secrets';

/** What a source parser yields; discovery adds `tracked` and `secretLike`. */
export type Item = Pick<Found, 'name' | 'value' | 'env' | 'source'>;

export { isRecord } from '../../../shared/guards';
