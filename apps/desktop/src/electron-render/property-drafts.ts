import { createContext } from 'react';

/**
 * Tracks open property drafts so document-level actions can tell a legal
 * preview from an invalid one. Invalid drafts never touch the document, but
 * they must keep their input and warn before a save or navigation drops them.
 */
export interface PropertyDraftRegistry {
  /** Records that one property input currently holds an invalid draft. */
  markInvalid(propertyId: string, label: string): void;
  /** Forgets a property input that unmounted or restored its committed value. */
  clear(propertyId: string): void;
  /** Shows the correction prompt while keeping the invalid input in place. */
  promptInvalid(label: string): void;
  /**
   * Shows the correction prompt for the first invalid draft and reports
   * whether one was open.
   */
  promptFirstInvalid(): boolean;
}

export const PropertyDraftContext = createContext<PropertyDraftRegistry | null>(
  null,
);
