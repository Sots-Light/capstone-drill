export function getConfig(environment = process.env) {
  const port = environment.PORT === undefined || environment.PORT === ""
    ? 3000
    : Number(environment.PORT);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a whole number from 1 to 65535");
  }

  const tokenSecret = environment.TOKEN_SECRET;
  if (typeof tokenSecret !== "string" || Buffer.byteLength(tokenSecret) < 32) {
    throw new Error("TOKEN_SECRET must be set to a random value of at least 32 bytes");
  }

  const ticketTokenSecret = environment.TICKET_TOKEN_SECRET;
  if (
    typeof ticketTokenSecret !== "string"
    || Buffer.byteLength(ticketTokenSecret) < 32
    || ticketTokenSecret === tokenSecret
  ) {
    throw new Error("TICKET_TOKEN_SECRET must be a separate random value of at least 32 bytes");
  }

  return { port, tokenSecret, ticketTokenSecret };
}
