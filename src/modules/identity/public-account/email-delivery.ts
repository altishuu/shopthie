import "server-only";

export type EmailDelivery = {
  isAvailable: () => Promise<boolean>;
  send: (message: {
    to: string;
    purpose: "confirmation" | "recovery";
    link: string;
  }) => Promise<void>;
};

/** No transport, credentials, or runtime enablement. */
export const disabledEmailDelivery: EmailDelivery = Object.freeze({
  async isAvailable() {
    return false;
  },
  async send() {
    throw new Error("Account email delivery is disabled");
  },
});
