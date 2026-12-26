// Job logs of a public repository can be read by anyone signed in to GitHub, so an email
// address must never be printed in full. "jane@example.com" becomes "j***@example.com".
export const maskEmails = (text) => String(text)
  .replace(/([A-Z0-9])[A-Z0-9._%+'-]*@([A-Z0-9-]+(?:\.[A-Z0-9-]+)+)/gi, '$1***@$2');
