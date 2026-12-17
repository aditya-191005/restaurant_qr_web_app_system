"use client";

import { AlertCircle, CheckCircle2, Eye, EyeOff } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type AnimationEvent,
  type InputHTMLAttributes,
} from "react";
import { cn } from "@/lib/cn";
import { EASE_OUT_EXPO, fieldShakeAnimation } from "@/lib/motion";

interface FloatingFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "size" | "placeholder"
> {
  label: string;
  value: string;
  error?: string;
  isValid?: boolean;
  glowError?: boolean;
  shakeKey?: number;
  enablePasswordToggle?: boolean;
}

function hasBrowserAutofill(input: HTMLInputElement | null): boolean {
  if (!input) {
    return false;
  }
  if (input.value.length > 0) {
    return true;
  }
  try {
    return input.matches(":-webkit-autofill") || input.matches(":autofill");
  } catch {
    return false;
  }
}

/**
 * Minimalist underline input with animated floating label, center-expanding
 * focus underline, browser autofill detection, validation states, and password toggle.
 */
export const FloatingField = forwardRef<HTMLInputElement, FloatingFieldProps>(
  function FloatingField(
    {
      label,
      value,
      error,
      isValid = false,
      glowError = false,
      shakeKey = 0,
      enablePasswordToggle = false,
      type = "text",
      id,
      className,
      onFocus,
      onBlur,
      onChange,
      onAnimationStart,
      disabled,
      ...props
    },
    ref,
  ) {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const errorId = `${inputId}-error`;
    const localInputRef = useRef<HTMLInputElement | null>(null);

    const [isFocused, setIsFocused] = useState(false);
    const [isAutofilled, setIsAutofilled] = useState(false);
    const [showPassword, setShowPassword] = useState(false);

    const setRefs = useCallback(
      (node: HTMLInputElement | null) => {
        localInputRef.current = node;
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref],
    );

    // Detect browser autofill that occurs on initial load before user interaction
    useEffect(() => {
      const syncAutofillState = () => {
        if (hasBrowserAutofill(localInputRef.current)) {
          setIsAutofilled(true);
        }
      };

      const rafId = window.requestAnimationFrame(syncAutofillState);
      const t1 = window.setTimeout(syncAutofillState, 120);
      const t2 = window.setTimeout(syncAutofillState, 500);

      return () => {
        window.cancelAnimationFrame(rafId);
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    }, []);

    const isPasswordMode = enablePasswordToggle && type === "password";
    const resolvedType = isPasswordMode && showPassword ? "text" : type;
    const isFloated = isFocused || value.length > 0 || isAutofilled;
    const hasValidationError = Boolean(error);
    const isErrorVisual = hasValidationError || glowError;
    const showValidIndicator =
      isValid && !isErrorVisual && !isPasswordMode && value.length > 0;

    const handleAnimationStart = (event: AnimationEvent<HTMLInputElement>) => {
      if (event.animationName === "restro-autofill-start") {
        setIsAutofilled(true);
      } else if (event.animationName === "restro-autofill-cancel") {
        setIsAutofilled(hasBrowserAutofill(event.currentTarget));
      }
      onAnimationStart?.(event);
    };

    return (
      <div className={cn("space-y-1.5", className)}>
        <motion.div
          key={shakeKey}
          animate={shakeKey > 0 ? fieldShakeAnimation : undefined}
          className={cn(
            "group relative pt-5 pb-2",
            disabled && "pointer-events-none cursor-not-allowed opacity-60",
          )}
        >
          <motion.label
            htmlFor={inputId}
            initial={false}
            animate={{
              y: isFloated ? -19 : 0,
              scale: isFloated ? 0.82 : 1,
            }}
            transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
            className={cn(
              "pointer-events-none absolute left-0 top-[21px] z-10 origin-left select-none bg-transparent text-sm transition-colors duration-200",
              isFloated ? "font-medium" : "font-normal",
              isErrorVisual
                ? "text-error"
                : isFocused
                  ? "text-primary"
                  : isFloated
                    ? "text-muted"
                    : "text-muted/80",
            )}
          >
            {label}
          </motion.label>

          <input
            ref={setRefs}
            id={inputId}
            type={resolvedType}
            value={value}
            disabled={disabled}
            aria-invalid={isErrorVisual}
            aria-describedby={hasValidationError ? errorId : undefined}
            onAnimationStart={handleAnimationStart}
            onFocus={(event) => {
              setIsFocused(true);
              if (hasBrowserAutofill(event.currentTarget)) {
                setIsAutofilled(true);
              }
              onFocus?.(event);
            }}
            onBlur={(event) => {
              setIsFocused(false);
              setIsAutofilled(hasBrowserAutofill(event.currentTarget));
              onBlur?.(event);
            }}
            onChange={(event) => {
              setIsAutofilled(hasBrowserAutofill(event.currentTarget));
              onChange?.(event);
            }}
            className={cn(
              "restro-underline-input block w-full min-w-0 bg-transparent text-sm leading-5 text-ink caret-primary focus:outline-none disabled:cursor-not-allowed",
              isPasswordMode || showValidIndicator ? "pr-9" : "pr-1",
            )}
            {...props}
          />

          {/* Subtle green validation indicator for valid email */}
          <AnimatePresence initial={false}>
            {showValidIndicator ? (
              <motion.span
                key="valid-check"
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                aria-hidden="true"
                className="pointer-events-none absolute right-0 bottom-2.5 flex h-5 w-5 items-center justify-center text-success"
              >
                <CheckCircle2 className="h-4 w-4" />
              </motion.span>
            ) : null}
          </AnimatePresence>

          {/* Password visibility toggle aligned at the right end */}
          {isPasswordMode ? (
            <button
              type="button"
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute right-0 bottom-1.5 flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:pointer-events-none"
            >
              <AnimatePresence mode="wait" initial={false}>
                {showPassword ? (
                  <motion.span
                    key="eye-off"
                    initial={{ opacity: 0, scale: 0.78 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.78 }}
                    transition={{ duration: 0.14 }}
                    className="flex items-center justify-center"
                  >
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  </motion.span>
                ) : (
                  <motion.span
                    key="eye"
                    initial={{ opacity: 0, scale: 0.78 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.78 }}
                    transition={{ duration: 0.14 }}
                    className="flex items-center justify-center"
                  >
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
          ) : null}

          {/* Resting 1px underline */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border transition-colors duration-200 group-hover:bg-border-strong"
          />

          {/* Active underline animated from center on focus or error */}
          <motion.span
            aria-hidden="true"
            initial={false}
            animate={{
              scaleX: isFocused || isErrorVisual ? 1 : 0,
              opacity: isFocused || isErrorVisual ? 1 : 0,
            }}
            transition={{ duration: 0.26, ease: EASE_OUT_EXPO }}
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-0 h-[2px] origin-center",
              isErrorVisual ? "bg-error" : "bg-primary",
            )}
            style={{
              boxShadow: glowError
                ? "0 2px 12px var(--restro-error-glow)"
                : isFocused && !isErrorVisual
                  ? "0 2px 10px color-mix(in srgb, var(--restro-primary) 30%, transparent)"
                  : undefined,
            }}
          />
        </motion.div>

        <AnimatePresence initial={false}>
          {hasValidationError ? (
            <motion.p
              id={errorId}
              role="alert"
              initial={{ opacity: 0, y: -4, height: 0 }}
              animate={{ opacity: 1, y: 0, height: "auto" }}
              exit={{ opacity: 0, y: -4, height: 0 }}
              transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
              className="flex items-center gap-1.5 overflow-hidden text-xs font-medium text-error"
            >
              <AlertCircle
                className="h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>{error}</span>
            </motion.p>
          ) : null}
        </AnimatePresence>
      </div>
    );
  },
);
