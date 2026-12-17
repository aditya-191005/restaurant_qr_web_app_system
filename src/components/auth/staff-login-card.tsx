"use client";

import { AlertCircle, CheckCircle2, ShieldAlert, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { BrandMark } from "@/components/auth/brand-mark";
import { RestroIllustration } from "@/components/auth/restro-illustration";
import { FloatingField } from "@/components/ui/floating-field";
import {
  LoginButton,
  type LoginButtonVisualState,
} from "@/components/ui/login-button";
import { cardEntranceVariants, notificationVariants } from "@/lib/motion";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ValidationErrors {
  email?: string;
  password?: string;
}

type BannerState =
  | {
      kind: "incorrect";
      message: string;
      remainingAttempts: number;
    }
  | {
      kind: "locked";
      message: string;
      lockDurationSeconds: number;
      remainingLockSeconds: number;
    }
  | {
      kind: "success";
      message: string;
    }
  | null;

function validateEmail(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return "Email is required.";
  }
  if (!EMAIL_REGEX.test(trimmed)) {
    return "Please enter a valid email address.";
  }
  return undefined;
}

function validatePassword(value: string): string | undefined {
  if (!value) {
    return "Password is required.";
  }
  return undefined;
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Centered flat illustration-led Staff Login composition using the #Restro design system.
 */
export function StaffLoginCard() {
  const router = useRouter();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const emailTypingTimerRef = useRef<number | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [hasSubmittedOnce, setHasSubmittedOnce] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [passwordGlowError, setPasswordGlowError] = useState(false);
  const [passwordShakeKey, setPasswordShakeKey] = useState(0);
  const [buttonErrorLocked, setButtonErrorLocked] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  const [lockedUntilMs, setLockedUntilMs] = useState<number | null>(null);
  const [lockDurationSeconds, setLockDurationSeconds] = useState(0);
  const [remainingLockSeconds, setRemainingLockSeconds] = useState(0);
  const [banner, setBanner] = useState<BannerState>(null);

  const isAccountLocked = lockedUntilMs !== null && remainingLockSeconds > 0;

  useEffect(() => {
    return () => {
      if (emailTypingTimerRef.current !== null) {
        window.clearTimeout(emailTypingTimerRef.current);
      }
    };
  }, []);

  // Live countdown ticker while an account lock is active
  useEffect(() => {
    if (lockedUntilMs === null) {
      return;
    }

    const updateRemaining = () => {
      const diffMs = lockedUntilMs - Date.now();
      if (diffMs <= 0) {
        setLockedUntilMs(null);
        setRemainingLockSeconds(0);
        setButtonErrorLocked(false);
        setPasswordGlowError(false);
        setBanner((current) => (current?.kind === "locked" ? null : current));
        return false;
      }

      const nextSeconds = Math.ceil(diffMs / 1000);
      setRemainingLockSeconds(nextSeconds);
      setBanner((current) =>
        current?.kind === "locked"
          ? { ...current, remainingLockSeconds: nextSeconds }
          : current,
      );
      return true;
    };

    const interval = window.setInterval(() => {
      if (!updateRemaining()) {
        window.clearInterval(interval);
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [lockedUntilMs]);

  const handleEmailChange = (nextEmail: string) => {
    setEmail(nextEmail);
    setIsAuthenticated(false);
    setButtonErrorLocked(false);
    setPasswordGlowError(false);

    if (emailTypingTimerRef.current !== null) {
      window.clearTimeout(emailTypingTimerRef.current);
      emailTypingTimerRef.current = null;
    }

    setLockedUntilMs(null);
    setRemainingLockSeconds(0);
    setBanner((current) =>
      current?.kind === "locked" || current?.kind === "success"
        ? null
        : current,
    );

    const clearedAfterTyping = email.length > 0 && nextEmail.length === 0;
    if (clearedAfterTyping) {
      setEmailTouched(true);
    }

    if (emailTouched || hasSubmittedOnce || clearedAfterTyping) {
      setFieldErrors((prev) => ({
        ...prev,
        email: validateEmail(nextEmail),
      }));
      return;
    }

    // Natural live email-format validation while typing after a brief pause
    if (nextEmail.trim().length > 0) {
      emailTypingTimerRef.current = window.setTimeout(() => {
        setEmailTouched(true);
        setFieldErrors((prev) => ({
          ...prev,
          email: validateEmail(nextEmail),
        }));
      }, 450);
    }
  };

  const handlePasswordChange = (nextPassword: string) => {
    setPassword(nextPassword);
    setIsAuthenticated(false);
    setPasswordGlowError(false);
    setButtonErrorLocked(false);

    if (banner?.kind === "success") {
      setBanner(null);
    }

    const clearedAfterTyping = password.length > 0 && nextPassword.length === 0;
    if (clearedAfterTyping) {
      setPasswordTouched(true);
    }

    if (passwordTouched || hasSubmittedOnce || clearedAfterTyping) {
      setFieldErrors((prev) => ({
        ...prev,
        password: validatePassword(nextPassword),
      }));
    }
  };

  const handleEmailBlur = () => {
    if (emailTypingTimerRef.current !== null) {
      window.clearTimeout(emailTypingTimerRef.current);
      emailTypingTimerRef.current = null;
    }

    if (!email && !hasSubmittedOnce && !emailTouched) {
      return;
    }
    setEmailTouched(true);
    setFieldErrors((prev) => ({
      ...prev,
      email: validateEmail(email),
    }));
  };

  const handlePasswordBlur = () => {
    if (!password && !hasSubmittedOnce && !passwordTouched) {
      return;
    }
    setPasswordTouched(true);
    setFieldErrors((prev) => ({
      ...prev,
      password: validatePassword(password),
    }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting || isAccountLocked || isAuthenticated) {
      return;
    }

    if (emailTypingTimerRef.current !== null) {
      window.clearTimeout(emailTypingTimerRef.current);
      emailTypingTimerRef.current = null;
    }

    setHasSubmittedOnce(true);
    setEmailTouched(true);
    setPasswordTouched(true);

    const emailError = validateEmail(email);
    const passwordError = validatePassword(password);
    setFieldErrors({ email: emailError, password: passwordError });

    if (emailError || passwordError) {
      if (emailError) {
        emailRef.current?.focus();
      } else {
        passwordRef.current?.focus();
      }
      return;
    }

    setIsSubmitting(true);
    setPasswordGlowError(false);
    setButtonErrorLocked(false);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const body = (await res.json()) as {
        authenticated?: boolean;
        user?: { role?: "admin" | "reception" | "kitchen" };
        error?: string;
        remainingAttempts?: number;
        lockDurationSeconds?: number;
        remainingLockSeconds?: number;
        lockedUntilMs?: number;
      };

      if (res.ok && body.authenticated) {
        setIsAuthenticated(true);
        setLockedUntilMs(null);
        setRemainingLockSeconds(0);
        setBanner({
          kind: "success",
          message: "Login successful. Welcome back!",
        });
        const nextRoute =
          body.user?.role === "admin"
            ? "/admin"
            : body.user?.role === "kitchen"
              ? "/kitchen"
              : body.user?.role === "reception"
                ? "/reception"
                : null;
        if (nextRoute) {
          router.push(nextRoute);
          router.refresh();
        }
        return;
      }

      if (res.status === 423 || body.lockedUntilMs) {
        const lockDuration = body.lockDurationSeconds ?? 30;
        const remainingLock = body.remainingLockSeconds ?? lockDuration;
        setLockedUntilMs(
          body.lockedUntilMs ?? Date.now() + remainingLock * 1000,
        );
        setLockDurationSeconds(lockDuration);
        setRemainingLockSeconds(remainingLock);
        setPasswordGlowError(true);
        setPasswordShakeKey((prev) => prev + 1);
        setButtonErrorLocked(true);
        setBanner({
          kind: "locked",
          message:
            body.error ??
            "Too many failed attempts. This account is temporarily locked.",
          lockDurationSeconds: lockDuration,
          remainingLockSeconds: remainingLock,
        });
        return;
      }

      setPasswordGlowError(true);
      setPasswordShakeKey((prev) => prev + 1);
      setButtonErrorLocked(true);
      setBanner({
        kind: "incorrect",
        message: body.error ?? "Invalid email or password.",
        remainingAttempts: body.remainingAttempts ?? 0,
      });
    } catch {
      setPasswordGlowError(true);
      setPasswordShakeKey((prev) => prev + 1);
      setButtonErrorLocked(true);
      setBanner({
        kind: "incorrect",
        message: "Unable to reach authentication service.",
        remainingAttempts: 0,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const isEmailValid =
    email.trim().length > 0 && validateEmail(email) === undefined;

  const buttonState: LoginButtonVisualState = (() => {
    if (isAuthenticated) return "success";
    if (isSubmitting) return "loading";
    if (isAccountLocked) return "blocked";
    if (buttonErrorLocked) return "error-locked";
    return "idle";
  })();

  return (
    <motion.section
      aria-labelledby="staff-login-heading"
      variants={cardEntranceVariants}
      initial="hidden"
      animate="visible"
      className="w-full max-w-[920px]"
    >
      <div
        className="grid grid-cols-1 overflow-hidden rounded-3xl border border-border bg-card transition-[background-color,border-color,box-shadow] duration-300 lg:grid-cols-12"
        style={{ boxShadow: "var(--restro-card-shadow)" }}
      >
        {/* Flat Vector Illustration Area (Top on Mobile, Left on Desktop) */}
        <div
          className="relative flex flex-col items-center justify-center border-b border-border px-6 pb-3 pt-5 lg:col-span-6 lg:border-b-0 lg:border-r lg:p-10"
          style={{
            backgroundColor:
              "color-mix(in srgb, var(--restro-primary) 4%, var(--restro-section))",
          }}
        >
          <div className="w-full max-w-[240px] sm:max-w-[280px] lg:max-w-[380px]">
            <RestroIllustration />
          </div>
          <div className="mt-2 hidden text-center lg:block">
            <p className="font-heading text-base font-medium tracking-[-0.01em] text-ink">
              Kitchen, Floor &amp; Service Operations
            </p>
            <p className="mt-1 text-xs text-muted">
              Authorized restaurant staff workstation access
            </p>
          </div>
        </div>

        {/* Prominent Flat Login Form Panel */}
        <div className="flex flex-col justify-center bg-card p-6 sm:p-9 lg:col-span-6 lg:p-10">
          <div className="mb-7 space-y-4">
            <BrandMark />
            <div className="space-y-1.5">
              <h1
                id="staff-login-heading"
                className="font-heading text-2xl font-semibold tracking-[-0.025em] text-ink sm:text-[1.85rem]"
              >
                Staff Login
              </h1>
              <p className="text-sm leading-relaxed text-muted">
                Sign in with your staff credentials to continue.
              </p>
            </div>
          </div>

          {/* Smooth Animated Notification */}
          <AnimatePresence mode="wait" initial={false}>
            {banner ? (
              <motion.div
                key={banner.kind}
                role={banner.kind === "success" ? "status" : "alert"}
                aria-live="polite"
                variants={notificationVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className={
                  banner.kind === "success"
                    ? "mb-5 flex items-start gap-3 rounded-xl border border-success-border bg-success-bg px-4 py-3 text-success"
                    : "mb-5 flex items-start gap-3 rounded-xl border border-error-border bg-error-bg px-4 py-3 text-error"
                }
              >
                {banner.kind === "success" ? (
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : banner.kind === "locked" ? (
                  <ShieldAlert
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                )}

                <div className="min-w-0 flex-1 space-y-0.5">
                  {banner.kind === "success" ? (
                    <p className="text-sm font-medium">{banner.message}</p>
                  ) : banner.kind === "locked" ? (
                    <>
                      <p className="text-sm font-semibold">
                        Account temporarily locked
                      </p>
                      <p className="text-xs leading-relaxed opacity-90">
                        {banner.message}
                      </p>
                      <p className="pt-0.5 font-mono text-xs font-semibold tabular-nums">
                        Lock duration: {lockDurationSeconds}s · Try again in{" "}
                        {formatDuration(banner.remainingLockSeconds)}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold">{banner.message}</p>
                      {banner.remainingAttempts > 0 ? (
                        <p className="text-xs font-medium opacity-90">
                          {banner.remainingAttempts}{" "}
                          {banner.remainingAttempts === 1
                            ? "attempt"
                            : "attempts"}{" "}
                          remaining
                        </p>
                      ) : null}
                    </>
                  )}
                </div>

                {banner.kind === "incorrect" ? (
                  <button
                    type="button"
                    onClick={() => setBanner(null)}
                    aria-label="Dismiss notification"
                    className="rounded-md p-1 transition-colors hover:bg-error/10 focus-visible:outline-2 focus-visible:outline-error"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </motion.div>
            ) : null}
          </AnimatePresence>

          {/* Login Form — Only Email, Password, and Login Button */}
          <form
            noValidate
            onSubmit={handleSubmit}
            aria-busy={isSubmitting}
            className="space-y-4"
          >
            <FloatingField
              ref={emailRef}
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              disabled={isSubmitting}
              isValid={isEmailValid}
              error={fieldErrors.email}
              onChange={(event) => handleEmailChange(event.target.value)}
              onBlur={handleEmailBlur}
            />

            <FloatingField
              ref={passwordRef}
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              disabled={isSubmitting}
              error={fieldErrors.password}
              glowError={passwordGlowError}
              shakeKey={passwordShakeKey}
              enablePasswordToggle
              onChange={(event) => handlePasswordChange(event.target.value)}
              onBlur={handlePasswordBlur}
            />

            <div className="pt-2">
              <LoginButton
                state={buttonState}
                lockedCountdownSeconds={remainingLockSeconds}
              />
            </div>
          </form>
        </div>
      </div>
    </motion.section>
  );
}
