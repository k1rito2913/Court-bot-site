import { useRef, useState } from "react";
import { Button, ConfirmDialog, Field, Modal } from "../../components/ui";
import { Overlay, SectionTitleMenu } from "../DocflowTemplates";
import { StatusMenu, type MemberStatus } from "../Staff";
import { HearingCard, Floating, anchorOf, type Anchor } from "../calendar/Popovers";
import { DEMO_HEARINGS } from "./demo";
import { Example, Examples } from "./kit";
import type { KitItem } from "./types";

function ModalItem() {
  const [open, setOpen] = useState(false);
  return (
    <Example code="<Modal open title description onClose footer>…</Modal>">
      <Button onClick={() => setOpen(true)}>Открыть окно</Button>
      <Modal
        open={open}
        title="Заголовок окна"
        description="Пояснение под заголовком"
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Отмена</Button>
            <Button variant="primary" onClick={() => setOpen(false)}>
              Сохранить
            </Button>
          </>
        }
      >
        <Field label="Название">
          <input placeholder="Введите название" />
        </Field>
      </Modal>
    </Example>
  );
}

function ConfirmItem() {
  const [open, setOpen] = useState(false);
  return (
    <Example code="<ConfirmDialog open title description confirmLabel onConfirm onCancel />">
      <Button variant="danger" onClick={() => setOpen(true)}>
        Удалить…
      </Button>
      <ConfirmDialog open={open} title="Удалить запись?" description="Действие необратимо." onConfirm={() => setOpen(false)} onCancel={() => setOpen(false)} />
    </Example>
  );
}

function OverlayItem() {
  const [open, setOpen] = useState(false);
  return (
    <Example code="<Overlay open title onClose narrow> — pages/DocflowTemplates.tsx">
      <Button onClick={() => setOpen(true)}>Открыть просмотр</Button>
      <Overlay open={open} title="Крупный просмотр" onClose={() => setOpen(false)} narrow>
        <div className="sheet-paper-empty">Лист</div>
      </Overlay>
    </Example>
  );
}

function DropdownItem() {
  const [status, setStatus] = useState<MemberStatus>("ACTIVE");
  const listRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ top: number; left: number } | null>(null);
  return (
    <Examples>
      <Example title="Меню выбора с отметкой" code="<StatusMenu value onChange /> — pages/Staff.tsx">
        <StatusMenu value={status} onChange={setStatus} />
      </Example>
      <Example title="Меню действий: пункты menu-item" code="<SectionTitleMenu /> — «Добавить секцию» в редакторе акта">
        <button
          type="button"
          className="btn-text"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu(menu ? null : { top: rect.bottom + 6, left: rect.left });
          }}
        >
          Добавить секцию
        </button>
        {menu && <SectionTitleMenu listRef={listRef} top={menu.top} left={menu.left} sections={[]} onPick={() => setMenu(null)} />}
      </Example>
    </Examples>
  );
}

function PopoverItem() {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  return (
    <Example code="<Floating anchor width label onClose><HearingCard /></Floating> — pages/calendar/Popovers.tsx">
      <button type="button" className="btn btn-secondary" onClick={(e) => setAnchor(anchor ? null : anchorOf(e.currentTarget))}>
        Открыть карточку заседания
      </button>
      {anchor && (
        <Floating anchor={anchor} width={360} compact={false} label="Заседание" onClose={() => setAnchor(null)}>
          <HearingCard item={DEMO_HEARINGS[0]!} onClose={() => setAnchor(null)} />
        </Floating>
      )}
    </Example>
  );
}

export const OVERLAYS: KitItem[] = [
  { id: "modal", name: "Modal", Component: ModalItem },
  { id: "confirm-dialog", name: "ConfirmDialog", Component: ConfirmItem },
  { id: "overlay", name: "Overlay", Component: OverlayItem },
  { id: "dropdown", name: "Dropdown", Component: DropdownItem },
  { id: "popover", name: "Popover", Component: PopoverItem },
];
