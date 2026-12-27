import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button as AriaButton } from 'react-aria-components';
import { useForgotPassword, useResetWithCode } from '@/api/auth';
import { ApiError, NetworkError } from '@/api/client';
import { Icon } from '@/components/staff/Icon';
import { Button } from '@/components/ui/Button';
import { ErrorSummary, type SummaryError } from '@/components/ui/ErrorSummary';
import { TextField } from '@/components/ui/TextField';

/** The server checks the real minimum; this only catches the obvious before sending. */
const MIN_LENGTH = 12;
const CODE_FIELDS = ['code', 'newPassword', 'confirmPassword'] as const;
type CodeField = (typeof CODE_FIELDS)[number];

/** A message for a failed request that is not about one field. */
function useFailure(error: unknown): string | undefined {
  const { t } = useTranslation();
  if (error instanceof NetworkError) return t('common.networkError');
  if (error instanceof ApiError && error.code !== 'VALIDATION_FAILED') {
    return error.status === 429 ? t('login.tooMany') : t('common.serverError');
  }
  return undefined;
}

/**
 * Forgotten password, in two steps. The email address gets a 6-digit code by SMS to the mobile
 * number on the account; the code and a new password then set it. Accounts without a mobile number
 * (or when the text cannot be sent) go to the administrators instead, as before. The page says
 * the same thing either way, so it never reveals which addresses have accounts.
 */
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const request = useForgotPassword();
  const reset = useResetWithCode();
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string>();
  const [values, setValues] = useState<Record<CodeField, string>>({
    code: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [errors, setErrors] = useState<Partial<Record<CodeField, string>>>({});
  const [resent, setResent] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const requestFailure = useFailure(request.error);
  const resetFailure = useFailure(reset.error);

  const moveTo = (next: typeof step) => {
    setStep(next);
    requestAnimationFrame(() => heading.current?.focus());
  };

  const onEmail = (event: FormEvent) => {
    event.preventDefault();
    const address = email.trim();
    const problem = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? undefined : t('login.emailError');
    setEmailError(problem);
    if (problem) return;
    request.mutate({ email: address }, { onSuccess: () => moveTo('code') });
  };

  const resend = () => {
    setResent(false);
    request.mutate({ email: email.trim() }, { onSuccess: () => setResent(true) });
  };

  const set = (field: CodeField) => (value: string) => setValues((v) => ({ ...v, [field]: value }));

  const onReset = (event: FormEvent) => {
    event.preventDefault();
    const found: Partial<Record<CodeField, string>> = {};
    if (!/^\d{6}$/.test(values.code.replace(/\s/g, ''))) found.code = t('forgotPassword.codeError');
    if ([...new Intl.Segmenter().segment(values.newPassword)].length < MIN_LENGTH) {
      found.newPassword = t('password.tooShort', { count: MIN_LENGTH });
    }
    if (values.confirmPassword !== values.newPassword) {
      found.confirmPassword = t('password.mismatch');
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    reset.mutate(
      {
        email: email.trim(),
        code: values.code.replace(/\s/g, ''),
        newPassword: values.newPassword,
      },
      {
        onSuccess: () => moveTo('done'),
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'VALIDATION_FAILED') {
            setErrors({
              code: error.fieldErrors.code?.[0] ?? error.fieldErrors.email?.[0],
              newPassword: error.fieldErrors.newPassword?.[0],
            });
          }
        },
      },
    );
  };

  const back = (
    <p className="border-rule mt-8 border-t pt-6 text-sm">
      <Link to="/login" className="inline-flex items-center gap-1">
        <Icon name="chevronLeft" className="size-4" />
        {t('forgotPassword.backToSignIn')}
      </Link>
    </p>
  );
  const title = (text: string) => (
    <>
      <title>{`${text} | ${t('common.serviceName')}`}</title>
      <h1 ref={heading} tabIndex={-1} className="text-3xl leading-tight font-bold outline-none">
        {text}
      </h1>
    </>
  );

  if (step === 'done') {
    return (
      <>
        {title(t('forgotPassword.doneTitle'))}
        <p className="mt-4 mb-8">{t('forgotPassword.doneBody')}</p>
        <Link
          to="/login"
          className="bg-brand hover:bg-brand-dark inline-flex min-h-11 w-full items-center justify-center rounded-[var(--radius-control)] px-4 font-semibold !text-white !no-underline"
        >
          {t('forgotPassword.signIn')}
        </Link>
      </>
    );
  }

  if (step === 'code') {
    const summary: SummaryError[] = CODE_FIELDS.flatMap((id) => {
      const message = errors[id];
      return message ? [{ id, message }] : [];
    });
    return (
      <>
        {title(t('forgotPassword.codeTitle'))}
        <p className="mt-4">{t('forgotPassword.codeBody', { email: email.trim() })}</p>
        <p className="text-ink-muted mt-2 mb-8 text-sm">{t('forgotPassword.noPhone')}</p>
        <ErrorSummary
          errors={summary}
          message={summary.length === 0 ? (resetFailure ?? requestFailure) : undefined}
        />
        <form noValidate onSubmit={onReset}>
          {/* Lets password managers save the new password against the right account. */}
          <input
            type="text"
            name="username"
            autoComplete="username"
            value={email}
            readOnly
            hidden
          />
          <TextField
            id="code"
            label={t('forgotPassword.code')}
            value={values.code}
            onChange={set('code')}
            inputMode="numeric"
            autoComplete="one-time-code"
            spellCheck={false}
            error={errors.code}
          />
          <TextField
            id="newPassword"
            label={t('password.new')}
            hint={t('password.newHint', { count: MIN_LENGTH })}
            value={values.newPassword}
            onChange={set('newPassword')}
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            error={errors.newPassword}
          />
          <TextField
            id="confirmPassword"
            label={t('password.confirm')}
            value={values.confirmPassword}
            onChange={set('confirmPassword')}
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            error={errors.confirmPassword}
          />
          <Button type="submit" isDisabled={reset.isPending} className="w-full">
            {reset.isPending ? t('password.saving') : t('forgotPassword.setPassword')}
          </Button>
        </form>
        <p className="mt-4 text-sm" aria-live="polite">
          <AriaButton
            onPress={resend}
            isDisabled={request.isPending}
            className="text-link data-[focus-visible]:outline-focus-ring cursor-default rounded-[2px] font-semibold outline-none data-[focus-visible]:outline-2 data-[hovered]:underline"
          >
            {t('forgotPassword.resend')}
          </AriaButton>
          {resent && <span className="text-ink-muted ms-2">{t('forgotPassword.resent')}</span>}
        </p>
        {back}
      </>
    );
  }

  return (
    <>
      <title>{`${t('forgotPassword.title')} | ${t('common.serviceName')}`}</title>
      <p className="text-brand text-sm font-semibold tracking-wide uppercase">
        {t('login.eyebrow')}
      </p>
      <h1 className="mt-1 text-3xl leading-tight font-bold">{t('forgotPassword.title')}</h1>
      <p className="text-ink-muted mt-2 mb-8">{t('forgotPassword.lead')}</p>
      <ErrorSummary
        errors={emailError ? [{ id: 'email', message: emailError }] : []}
        message={emailError ? undefined : requestFailure}
      />
      <form noValidate onSubmit={onEmail}>
        <TextField
          id="email"
          label={t('forgotPassword.email')}
          value={email}
          onChange={setEmail}
          type="email"
          inputMode="email"
          autoComplete="username"
          spellCheck={false}
          error={emailError}
        />
        <Button type="submit" isDisabled={request.isPending} className="w-full">
          {request.isPending ? t('forgotPassword.sending') : t('forgotPassword.submit')}
        </Button>
      </form>
      {back}
    </>
  );
}
