import type { User } from "./User";

export interface PreAuthKey {
  id: string;
  key: string;
  user: User | null;
  reusable: boolean;
  ephemeral: boolean;
  used: boolean;
  expiration: string | null;
  description?: string;
  /** Present only on servers that support in-place updates. */
  editVersion?: string;
  createdAt: string;
  aclTags: string[];
}
