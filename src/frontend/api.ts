// Typed wrapper over rpc.call for the Api map in src/shared/api.ts.
import type { ApiMethod, ApiParams, ApiResult, GenerationChunk } from '../shared/api';
import type { RpcClient } from './rpc-client';

export interface ApiCallOptions {
    signal?: AbortSignal;
    /** Streaming chunks of generate.* calls. */
    onChunk?: (chunk: GenerationChunk) => void;
    timeoutMs?: number;
}

type CallArgs<M extends ApiMethod> = ApiParams<M> extends void
    ? [params?: undefined, options?: ApiCallOptions]
    : [params: ApiParams<M>, options?: ApiCallOptions];

export interface TypedApi {
    call<M extends ApiMethod>(method: M, ...args: CallArgs<M>): Promise<ApiResult<M>>;
}

export function createApi(rpc: Pick<RpcClient, 'call'>): TypedApi {
    return {
        call(method, ...args) {
            const [params, options] = args as [unknown, ApiCallOptions | undefined];
            return rpc.call(method, params, options as Parameters<RpcClient['call']>[2]);
        },
    };
}
