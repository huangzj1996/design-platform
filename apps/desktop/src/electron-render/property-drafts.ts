import { createContext } from 'react';

/**
 * Tracks open property drafts so document-level actions can tell a legal
 * preview from an invalid one. Invalid drafts never touch the document, but
 * they must keep their input and warn before a save or navigation drops them.
 */
export interface PropertyDraftRegistry {
  /** Records whether one property input currently holds an invalid draft. */
  setInvalid(propertyId: string, label: string, invalid: boolean): void;
  /** Forgets a property input that unmounted or restored its committed value. */
  clear(propertyId: string): void;
  /** Labels of every input whose draft is currently invalid. */
  invalidLabels(): string[];
  /** Shows the correction prompt while keeping the invalid input in place. */
  promptInvalid(label: string): void;
}

export const PropertyDraftContext = createContext<PropertyDraftRegistry | null>(
  null,
);
