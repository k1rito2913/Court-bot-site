import { useState } from "react";
import { DatePicker, RichTextEditor, SignerPicker } from "@court/ui";
import type { DeputyPermission } from "@court/core/deputy-permissions";
import { ComboField, ComboMultiField } from "../../components/ComboField";
import { MemberLookup } from "../../components/DiscordPicker";
import { todayIso } from "../../components/doc/sheet";
import { Button, Checkbox, ColorField, Field, FilterBar, StatusDot, Switch } from "../../components/ui";
import { DeputyPermissionPicker } from "../Settings";
import { InlineInput } from "../Staff";
import { DEMO_CHANNELS, DEMO_ROLES, DEMO_ROSTER, DEMO_SERVER } from "./demo";
import { Example, Examples } from "./kit";
import type { KitItem } from "./types";

function Input() {
  return (
    <div className="grid gap-8">
      <Examples>
        <Example title="Поле с подписью — сайт и панель" code="<Field label hint><input /></Field> · label + field (input без класса — тот же вид)">
          <div className="w-full">
            <Field label="Ник на форуме" hint="Подсказка под полем">
              <input placeholder="Как человек подписан на форуме" />
            </Field>
          </div>
        </Example>
        <Example title="Недоступное" code="<input disabled />">
          <input disabled defaultValue="Недоступно" />
        </Example>
      </Examples>
      <Examples>
        <Example title="Поле формы акта" code="field field-form">
          <input className="field field-form" defaultValue="Определение о принятии" />
        </Example>
        <Example title="Число" code='<input type="number" />'>
          <input type="number" className="w-28" defaultValue={12} />
        </Example>
      </Examples>
    </div>
  );
}

function Textarea() {
  return (
    <Examples>
      <Example title="Обычное" code="<textarea /> · field">
        <textarea rows={3} defaultValue={"Несколько строк\nтекста"} />
      </Example>
      <Example title="Форма акта" code="field field-multiline">
        <textarea className="field field-multiline" rows={2} defaultValue={"Определение\nо принятии искового заявления"} />
      </Example>
    </Examples>
  );
}

function Select() {
  return (
    <Examples>
      <Example title="Список" code="<select />">
        <select defaultValue="b">
          <option value="a">На рассмотрении</option>
          <option value="b">Принято</option>
          <option value="c" disabled>
            Недоступный пункт
          </option>
        </select>
      </Example>
      <Example title="Список формы акта" code="field field-form">
        <select className="field field-form" defaultValue="">
          <option value="">Без обращения</option>
          <option value="1">Иск о взыскании компенсации</option>
        </select>
      </Example>
    </Examples>
  );
}

function Filters() {
  const [search, setSearch] = useState("");
  return (
    <Example code="<FilterBar> поиск, списки, «Сбросить» </FilterBar>">
      <div className="w-full">
        <FilterBar>
          <input type="search" placeholder="Поиск по теме или автору" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select defaultValue="">
            <option value="">Любой статус</option>
            <option value="1">На рассмотрении</option>
          </select>
          <select defaultValue="">
            <option value="">Любые сроки</option>
            <option value="true">Только просроченные</option>
          </select>
          {search && (
            <Button size="sm" variant="ghost" onClick={() => setSearch("")}>
              Сбросить
            </Button>
          )}
        </FilterBar>
      </div>
    </Example>
  );
}

function CheckboxItem() {
  const [checked, setChecked] = useState(true);
  const [rights, setRights] = useState<DeputyPermission[]>(["workspace", "economy"]);
  return (
    <Examples>
      <Example title="Флажок с подсказкой" code="<Checkbox checked label hint onChange />">
        <Checkbox checked={checked} onChange={setChecked} label="Окончательное решение" hint="Нужно подтверждение от ПВС или ЗПВС" />
      </Example>
      <Example title="Список флажков с пояснениями" code="<DeputyPermissionPicker /> — pages/Settings.tsx">
        <DeputyPermissionPicker value={rights} grantable={["workspace", "docflow", "economy", "audit"]} onChange={setRights} />
      </Example>
    </Examples>
  );
}

function SwitchItem() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  return (
    <Example code="<Switch checked label onChange />">
      <Switch checked={on} label="Включено" onChange={setOn} />
      <Switch checked={off} label="Выключено" onChange={setOff} />
    </Example>
  );
}

function Color() {
  const [color, setColor] = useState("5865F2");
  return (
    <Example code="<ColorField label value onChange preview />">
      <ColorField label="Цвет метки" value={color} onChange={setColor} preview={<StatusDot name="Название статуса" color={color} />} />
    </Example>
  );
}

function DateItem() {
  const [date, setDate] = useState(todayIso());
  const [dateTime, setDateTime] = useState("");
  return (
    <Examples>
      <Example title="Дата" code="<DatePicker value today onChange /> — @court/ui">
        <DatePicker value={date} today={todayIso()} onChange={setDate} />
      </Example>
      <Example title="Дата и время" code="<DatePicker withTime … />">
        <DatePicker withTime value={dateTime} today={todayIso()} onChange={setDateTime} label="Дата и время" />
      </Example>
    </Examples>
  );
}

function Combo() {
  const [channel, setChannel] = useState(DEMO_CHANNELS[0]!.id);
  const [roles, setRoles] = useState([DEMO_ROLES[0]!.id]);
  return (
    <Examples>
      <Example title="Один из списка: поиск, ввод ID" code="<ComboField options value onChange />">
        <div className="w-full">
          <ComboField
            options={DEMO_CHANNELS.map((c) => ({ value: c.id, label: c.isForum ? `${c.name} (форум)` : `#${c.name}`, hint: c.category }))}
            value={channel}
            onChange={setChannel}
            emptyLabel="Не отправлять"
          />
        </div>
      </Example>
      <Example title="Несколько: метки с цветом" code="<ComboMultiField options value onChange />">
        <div className="w-full">
          <ComboMultiField options={DEMO_ROLES.map((r) => ({ value: r.id, label: r.name, color: r.color }))} value={roles} onChange={setRoles} placeholder="Добавить роль" />
        </div>
      </Example>
    </Examples>
  );
}

function Lookup() {
  const [picked, setPicked] = useState("");
  return (
    <Example code="<MemberLookup serverId value onPick /> — поиск по имени или Discord ID">
      <div className="w-full max-w-lg">
        <MemberLookup serverId={DEMO_SERVER} value={picked} onPick={(user) => setPicked(user?.discordUserId ?? "")} />
      </div>
    </Example>
  );
}

function Signer() {
  const [name, setName] = useState("");
  return (
    <Example code="<SignerPicker value roster taken keyOf onType onPick /> — @court/ui">
      <div className="w-full max-w-sm">
        <SignerPicker value={name} roster={DEMO_ROSTER} taken={["Анна Смирнова"]} keyOf={(r) => r.id} onType={setName} onPick={(r) => setName(r.name)} />
      </div>
    </Example>
  );
}

function RichText() {
  const [html, setHtml] = useState('<p>Текст раздела с <b>жирным</b>, <i>курсивом</i> и <span style="background-color: #d98b0d33">полем для заполнения</span>.</p>');
  return (
    <Example code="<RichTextEditor value onChange label /> — @court/ui">
      <div className="w-full max-w-3xl">
        <RichTextEditor value={html} onChange={setHtml} label="Текст раздела" placeholder="Текст раздела" />
      </div>
    </Example>
  );
}

function Inline() {
  const [value, setValue] = useState("Иван Петров");
  const [empty, setEmpty] = useState("");
  return (
    <Example code="<InlineInput value label onCommit /> — pages/Staff.tsx">
      <InlineInput value={value} label="Имя" strong onCommit={setValue} />
      <InlineInput value={empty} label="Паспорт" placeholder="Паспорт" onCommit={setEmpty} />
    </Example>
  );
}

export const INPUTS: KitItem[] = [
  { id: "input", name: "Input", Component: Input },
  { id: "textarea", name: "Textarea", Component: Textarea },
  { id: "select", name: "Select", Component: Select },
  { id: "filter-bar", name: "FilterBar", Component: Filters },
  { id: "checkbox", name: "Checkbox", Component: CheckboxItem },
  { id: "switch", name: "Switch", Component: SwitchItem },
  { id: "color-field", name: "ColorField", Component: Color },
  { id: "date-picker", name: "DatePicker", Component: DateItem },
  { id: "combo-field", name: "ComboField", Component: Combo },
  { id: "member-lookup", name: "MemberLookup", Component: Lookup },
  { id: "signer-picker", name: "SignerPicker", Component: Signer },
  { id: "rich-text-editor", name: "RichTextEditor", Component: RichText },
  { id: "inline-input", name: "InlineInput", Component: Inline },
];
