import { useRef, type ChangeEvent } from 'react';
import { Camera, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PAIR_BUTTON } from '@/mobile/components/ButtonPair';
import type { DocumentSource } from '@/mobile/lib/documents';
import { expectOwnSystemScreen } from '@/utils/own-system-screen';

interface CaptureButtonsProps {
  /** "Vyfotit". */
  cameraLabel: string;
  /** "Vybrat soubor" for a document, "Vybrat z fotek" for a photo. */
  pickLabel: string;
  /** The picker's `accept`: a document's `DOCUMENT_ACCEPT`, the gallery's `PHOTO_ACCEPT`; none lets any file be chosen. */
  pickAccept?: string;
  /** The picker takes several files (the gallery); the camera always gives one. */
  multiple?: boolean;
  disabled?: boolean;
  /** The chosen files and where they came from. A cancelled camera or picker never calls it. */
  onFiles: (files: File[], source: DocumentSource) => void;
}

/** Visually hidden but still in the layout: a file input iOS opens from a click on another element. */
const HIDDEN_INPUT = 'sr-only';

/**
 * "Vyfotit" and "Vybrat soubor" (README §13, `.m-capture`; spec §8.8, §9): two secondary buttons
 * of `ButtonPair`'s look (`PAIR_BUTTON`) under a list of documents or photos, each driving a hidden
 * file input. The camera's is exactly
 * `accept="image/*" capture="environment"`, which opens the system camera and hands back the
 * photograph as a `File`; the picker's `accept` is the caller's (a document's filter or the
 * gallery's photo types — naming JPEG and not HEIC makes WebKit convert a Photo Library original to
 * JPEG), and a picker with none (a plain file input) would offer every file.
 *
 * The input is opened by `click()` inside the button's own click handler — WKWebView opens a
 * picker only from a user gesture. Both inputs are emptied right after their files have been read,
 * so that choosing the same file again fires `change` (it does not when the value is unchanged),
 * and a cancelled picker fires no `change` at all: nothing is uploaded. Nothing is read from the
 * files here; the caller decides what to do with them.
 */
export function CaptureButtons({
  cameraLabel,
  pickLabel,
  pickAccept,
  multiple = false,
  disabled = false,
  onFiles,
}: CaptureButtonsProps) {
  const cameraInput = useRef<HTMLInputElement>(null);
  const pickInput = useRef<HTMLInputElement>(null);

  // The camera or the picker is another screen over the app on Android: say so before it opens,
  // so the background lock does not take it for the person leaving
  const open = (input: HTMLInputElement | null) => {
    expectOwnSystemScreen();
    input?.click();
  };

  const changed = (source: DocumentSource) => (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    // A copy of the list first: emptying the input empties its FileList too
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length > 0) onFiles(files, source);
  };

  return (
    <div className="mb-3.5 grid grid-cols-2 gap-2.5">
      <Button
        type="button"
        variant="secondary"
        className={PAIR_BUTTON}
        disabled={disabled}
        onClick={() => open(cameraInput.current)}
      >
        <Camera strokeWidth={1.75} aria-hidden />
        {cameraLabel}
      </Button>
      <Button
        type="button"
        variant="secondary"
        className={PAIR_BUTTON}
        disabled={disabled}
        onClick={() => open(pickInput.current)}
      >
        <Upload strokeWidth={1.75} aria-hidden />
        {pickLabel}
      </Button>
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        tabIndex={-1}
        aria-hidden
        className={HIDDEN_INPUT}
        onChange={changed('camera')}
      />
      <input
        ref={pickInput}
        type="file"
        accept={pickAccept}
        multiple={multiple}
        tabIndex={-1}
        aria-hidden
        className={HIDDEN_INPUT}
        onChange={changed('picker')}
      />
    </div>
  );
}
