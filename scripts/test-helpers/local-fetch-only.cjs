// Deliberately scoped to check:offline. Test cases may still substitute their own fake fetch.
const realFetch=globalThis.fetch;
globalThis.fetch=async (input,...args) => {
  const url=new URL(typeof input==='string'||input instanceof URL ? input : input.url);
  if (url.protocol==='data:' || ['127.0.0.1','localhost','[::1]'].includes(url.hostname)) return realFetch(input,...args);
  return Promise.reject(new Error('External fetch blocked by offline QA'));
};
