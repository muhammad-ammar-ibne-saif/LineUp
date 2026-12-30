"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { RequestFailed, send } from "@/lib/client-api";
import { ActionForm } from "./form";
import { Button } from "./ui";

const Announce = createContext<(message: string) => void>(() => {});
export const useAnnounce = () => useContext(Announce);

/** One quiet confirmation line, also read out by screen readers. */
export function Announcer({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const announce = useCallback((next: string) => {
    clearTimeout(timer.current);
    setMessage(next);
    timer.current = setTimeout(() => setMessage(""), 6000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Announce value={announce}>
      {children}
      <div role="status" className="pointer-events-none fixed inset-x-4 bottom-4 z-20 flex justify-center">
        {message && <p className="rounded-md bg-ink px-4 py-3 text-sm font-medium text-canvas">{message}</p>}
      </div>
    </Announce>
  );
}

type FormProps = Omit<ComponentProps<typeof ActionForm>, "onDone" | "onCancel" | "children">;

interface ActionDialogProps extends FormProps {
  trigger: string;
  look?: ComponentProps<typeof Button>["look"];
  title: string;
  description?: ReactNode;
  /** Confirmation to show, or a function that makes one from the reply. */
  done: string | ((result: any) => string);
  onDone?: (result: any) => void;
  children?: ReactNode;
}

/** A button that opens a form in the browser's own dialog, which handles focus and Escape. */
export function ActionDialog({ trigger, look = "outline", title, description, done, onDone, children, ...form }: ActionDialogProps) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const announce = useAnnounce();
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const close = () => dialog.current?.close();

  return (
    <>
      <Button look={look} onClick={() => setOpen(true)}>{trigger}</Button>
      {open && (
        <dialog
          ref={dialog}
          onClose={() => setOpen(false)}
          aria-label={title}
          className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg rounded-md border border-line bg-panel p-6 whitespace-normal"
        >
          <h2 className="text-lg font-semibold">{title}</h2>
          {description && <div className="mt-1.5 text-sm text-muted">{description}</div>}
          <ActionForm
            {...form}
            className="mt-6"
            onCancel={close}
            onDone={(result) => {
              close();
              announce(typeof done === "string" ? done : done(result));
              if (onDone) onDone(result);
              else router.refresh();
            }}
          >
            {children}
          </ActionForm>
        </dialog>
      )}
    </>
  );
}

interface ActionButtonProps extends Omit<ComponentProps<typeof Button>, "onClick"> {
  method?: string;
  path: string;
  body?: unknown;
  done: string | ((result: any) => string);
}

/** A button for a change that is safe to make in one click. */
export function ActionButton({ method = "POST", path, body, done, children, ...props }: ActionButtonProps) {
  const [pending, setPending] = useState(false);
  const router = useRouter();
  const announce = useAnnounce();
  async function run() {
    setPending(true);
    try {
      const result = await send(method, path, body);
      announce(typeof done === "string" ? done : done(result));
      router.refresh();
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      announce(error.message);
    } finally {
      setPending(false);
    }
  }
  return <Button look="outline" disabled={pending} aria-busy={pending} onClick={run} {...props}>{children}</Button>;
}
