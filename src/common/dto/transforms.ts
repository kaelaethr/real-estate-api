// Small input clean-ups used with class-transformer's @Transform in DTOs

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Emails are stored lowercase, so "Juan@Mail.com" and "juan@mail.com" are one
// account, and every lookup by email must clean the input the same way
export const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
