import { Eye, EyeOff } from "lucide-react"

interface PasswordVisibilityToggleProps {
  visible: boolean
  onToggle: () => void
  disabled?: boolean
  /** Associates the control with the password input for assistive tech. */
  controlsId: string
}

/**
 * Icon-only show/hide control for password fields. Labels and pressed state
 * are required so screen readers can announce the action and current state.
 */
export function PasswordVisibilityToggle({
  visible,
  onToggle,
  disabled = false,
  controlsId,
}: PasswordVisibilityToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-label={visible ? "Hide password" : "Show password"}
      aria-pressed={visible}
      aria-controls={controlsId}
      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors disabled:pointer-events-none disabled:opacity-50"
    >
      {visible ? (
        <EyeOff className="h-4 w-4" aria-hidden />
      ) : (
        <Eye className="h-4 w-4" aria-hidden />
      )}
    </button>
  )
}
