import type { RowProblem } from "../types/team.types.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Checks and cleans the typed fields of one person. Kept out of the DTO on purpose: a bulk
 * table needs a message per row and per cell, not one 400 for the whole request.
 */
export class MemberFields {
  static readonly PASSWORD_MIN = 8;

  /** Lower-case and trimmed: nexon's login matches the email exactly, and people type it in lower case. */
  static email(value: string): string | null {
    const email = value.trim().toLowerCase();
    return EMAIL.test(email) && email.length <= 254 ? email : null;
  }

  static name(value: string): string | null {
    const name = value.trim().replace(/\s+/g, " ");
    return name.length >= 1 && name.length <= 120 ? name : null;
  }

  /**
   * "+<country code><digits>", like the console's other phone fields: spaces, dashes and
   * brackets dropped, "00" read as "+", a bare 10-digit number taken as Indian (+91).
   */
  static phone(value: string): string | null {
    let text = value.replace(/[\s\-().]/g, "");
    if (text.startsWith("00")) text = `+${text.slice(2)}`;
    if (!/^\+?\d{10,15}$/.test(text)) return null;
    const digits = text.replace(/\D/g, "");
    if (text.startsWith("+")) return `+${digits}`;
    return digits.length === 10 ? `+91${digits}` : `+${digits}`;
  }

  static passwordProblem(value: string): string | null {
    if (value.length < MemberFields.PASSWORD_MIN) return `At least ${MemberFields.PASSWORD_MIN} characters`;
    if (value.length > 128) return "At most 128 characters";
    if (value.trim() !== value) return "No spaces at the start or end";
    return null;
  }

  /** The cleaned row, plus a problem for every field that is wrong. */
  static row<T extends { name: string; email: string; phone: string; password: string }>(
    input: T,
    row: number,
  ): { value: T; problems: RowProblem[] } {
    const problems: RowProblem[] = [];
    const name = MemberFields.name(input.name);
    if (!name) problems.push({ row, field: "name", message: "Enter the person's name" });
    const email = MemberFields.email(input.email);
    if (!email) problems.push({ row, field: "email", message: "Enter a valid email address" });
    const phone = MemberFields.phone(input.phone);
    if (!phone) problems.push({ row, field: "phone", message: "Enter a phone number, e.g. +91 98765 43210" });
    const password = MemberFields.passwordProblem(input.password);
    if (password) problems.push({ row, field: "password", message: password });
    return {
      value: { ...input, name: name ?? input.name, email: email ?? input.email, phone: phone ?? input.phone },
      problems,
    };
  }
}
