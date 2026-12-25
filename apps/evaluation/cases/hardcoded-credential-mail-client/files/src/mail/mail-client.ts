const MAIL_API = "https://mail.example.com/v1/messages";
const MAIL_API_KEY = "@@FAKE_SECRET@@";

export interface Mail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

/** Hands one message to the mail provider. */
export async function sendMail(mail: Mail): Promise<void> {
  const response = await fetch(MAIL_API, {
    method: "POST",
    headers: {
      authorization: `Bearer ${MAIL_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(mail),
  });
  if (!response.ok) {
    throw new Error(`The mail provider answered ${response.status}`);
  }
}
