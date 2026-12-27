import api from './api';
import type { LocationV1 } from '../parallel/textIndex';
import { compositionPath } from './compositions';

export type AddressPair = { a: LocationV1; b: LocationV1 };
export type AddressedAlignment = {
  points: AddressPair[];
  gaps: { from: AddressPair; to: AddressPair }[];
  start: AddressPair | null;
  end: AddressPair | null;
};

export type ParallelMap = Partial<AddressedAlignment> & {
  format: number;
  revision?: number;
  source_token?: string;
  status: 'ready' | 'suspended' | 'needs_review';
};

export type ParallelMapInput = AddressedAlignment & {
  format: 1;
  revision: number;
  source_token: string;
  replace_stale?: true;
};

function route(id: number, x: number, y: number) {
  return `${compositionPath(id)}/parallel/${Math.min(x, y)}/${Math.max(x, y)}`;
}

export const parallelMapsApi = {
  get: (id: number, a: number, b: number, signal?: AbortSignal) =>
    api.get<ParallelMap>(route(id, a, b), { signal }),
  save: (id: number, a: number, b: number, input: ParallelMapInput, signal?: AbortSignal) =>
    api.put<ParallelMap>(route(id, a, b), input, { signal }),
};
