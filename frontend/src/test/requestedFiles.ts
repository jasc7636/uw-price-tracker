/** The original files (`media`) and pictures of frames (`frames/2733`) of uploads that were asked for, in order. */
export const requestedFiles = (requests: Request[]) =>
  requests.flatMap(({ url }) => new URL(url).pathname.match(/^\/api\/v1\/observations\/\w+\/(media|frames\/.*)$/)?.[1] ?? [])
