export type RosterMember = {
  userId: string;
  name: string;
  position: string;
  positions: string[];
  signatureImage: string | null;
  honorable?: boolean;
  honorableSeal?: string | null;
};
