export interface SignupPasswordRuleCheck {
  id: 'minLength' | 'hasUppercase' | 'hasLowercase' | 'hasNumber' | 'hasSymbol';
  label: string;
  met: boolean;
}

export interface SignupPasswordEvaluation {
  valid: boolean;
  rules: SignupPasswordRuleCheck[];
}

export const STRONG_SIGNUP_PASSWORD_MIN_LENGTH = 8;

export const STRONG_SIGNUP_PASSWORD_ERROR =
  'Şifren en az 8 karakter olmalı; büyük harf, küçük harf, rakam ve sembol içermelidir.';

const UPPERCASE_REGEX = /[A-ZÇĞİÖŞÜ]/;
const LOWERCASE_REGEX = /[a-zçğıöşü]/;
const NUMBER_REGEX = /\d/;
const SYMBOL_REGEX = /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/;

/**
 * Evaluates the 5 strong-password rules strictly for Sign Up ("Katıl").
 * NEVER use this to restrict Log In ("Giriş Yap").
 */
export function evaluateStrongSignupPassword(password: string): SignupPasswordEvaluation {
  const rules: SignupPasswordRuleCheck[] = [
    {
      id: 'minLength',
      label: 'En az 8 karakter',
      met: password.length >= STRONG_SIGNUP_PASSWORD_MIN_LENGTH,
    },
    {
      id: 'hasUppercase',
      label: 'Büyük harf (A-Z)',
      met: UPPERCASE_REGEX.test(password),
    },
    {
      id: 'hasLowercase',
      label: 'Küçük harf (a-z)',
      met: LOWERCASE_REGEX.test(password),
    },
    {
      id: 'hasNumber',
      label: 'Rakam (0-9)',
      met: NUMBER_REGEX.test(password),
    },
    {
      id: 'hasSymbol',
      label: 'Sembol (!@#...)',
      met: SYMBOL_REGEX.test(password),
    },
  ];

  return {
    valid: rules.every((rule) => rule.met),
    rules,
  };
}
