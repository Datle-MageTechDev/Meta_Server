/**
 * The `proxyHops`-th entry of x-forwarded-for from the right: our proxy writes that one, the client cannot.
 * 0, or a header too short, means the socket's own address.
 */
export const clientAddress = (request, proxyHops) => {
  const forwarded = String(request.headers['x-forwarded-for'] || '').split(',');
  return (proxyHops > 0 && forwarded.at(-proxyHops)?.trim()) || String(request.socket.remoteAddress || '');
};
