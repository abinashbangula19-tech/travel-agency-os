const ALLOWED_RAW_PHONE_CHARS_REGEX = /^\+?[\d\s().-]+$/;
const FORMATTING_CHARS_REGEX = /[\s().-]/g;
const E164_DIGITS_REGEX = /^[1-9]\d{7,14}$/;
const COUNTRY_CODE_REGEX = /^\+?([1-9]\d{0,2})$/;

export function normalizePhoneE164(
  raw: string,
  defaultCountryCode = "+91",
): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !ALLOWED_RAW_PHONE_CHARS_REGEX.test(trimmed)) {
    return null;
  }

  const ccMatch = COUNTRY_CODE_REGEX.exec(defaultCountryCode.trim());
  const ccDigits = ccMatch?.[1];
  if (!ccDigits) {
    return null;
  }

  const cleaned = trimmed.replace(FORMATTING_CHARS_REGEX, "");
  if (cleaned.startsWith("+")) {
    const digits = cleaned.slice(1);
    return E164_DIGITS_REGEX.test(digits) ? `+${digits}` : null;
  }

  if (cleaned.startsWith("00")) {
    const digits = cleaned.slice(2);
    return E164_DIGITS_REGEX.test(digits) ? `+${digits}` : null;
  }

  const digits = cleaned.replace(/^0+/, "");
  if (digits.length < 8 || digits.length > 15) {
    return null;
  }

  // Only treat a leading country code as already present when the number is
  // longer than a typical 10-digit local mobile number (e.g., 12-digit 91...).
  if (
    digits.startsWith(ccDigits) &&
    digits.length >= 11 &&
    digits.length <= 15
  ) {
    return E164_DIGITS_REGEX.test(digits) ? `+${digits}` : null;
  }

  const full = `${ccDigits}${digits}`;
  return E164_DIGITS_REGEX.test(full) ? `+${full}` : null;
}
