export function requestMusic(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, init);
}
