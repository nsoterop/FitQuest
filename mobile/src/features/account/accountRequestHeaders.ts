// The account gate binds an API credential to the data version that opened the screen.
export function accountRequestHeaders(credential: string) {
  const [token, dataVersion] = credential.split('|');
  return {
    Authorization: `Bearer ${token}`,
    ...(dataVersion ? { 'X-FitQuest-Data-Version': dataVersion } : {}),
  };
}
