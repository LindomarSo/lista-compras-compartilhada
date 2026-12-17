import { booleanAttribute, Directive, effect, ElementRef, forwardRef, inject, input } from '@angular/core';
import { NG_VALIDATORS, NG_VALUE_ACCESSOR, type ControlValueAccessor, type Validator } from '@angular/forms';
import { preferences } from '../core/locale.ts';
import { parseDecimal } from './locale-preferences.ts';

@Directive({
  selector: 'input[ljDecimal], input[ljPrice]',
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => LocalizedDecimal), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => LocalizedDecimal), multi: true },
  ],
  host: {
    '(beforeinput)': 'beforeEdit($event)',
    '(input)': 'edit($event)',
    '(paste)': 'paste($event)',
    '(blur)': 'blur()',
  },
})
export class LocalizedDecimal implements ControlValueAccessor, Validator {
  readonly ljDecimal = input(20);
  readonly ljPrice = input(false, { transform: booleanAttribute });
  private readonly field = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  private value: number | null = null;
  private onChange = (_: number | null) => {};
  private onTouched = () => {};

  constructor() {
    effect(() => {
      const { locale } = preferences();
      if (document.activeElement !== this.field) this.render(locale);
    });
  }

  writeValue(value: number | null): void {
    this.value = value;
    this.field.value = '';
    this.render(preferences().locale);
  }

  registerOnChange(change: (value: number | null) => void): void { this.onChange = change; }
  registerOnTouched(touch: () => void): void { this.onTouched = touch; }
  setDisabledState(disabled: boolean): void { this.field.disabled = disabled; }

  validate() {
    return this.value !== null && !Number.isFinite(this.value) ? { decimal: true } : null;
  }

  beforeEdit(event: InputEvent): void {
    if (this.ljPrice() && event.inputType === 'insertText' && event.data && !/^\d+$/.test(event.data)) {
      event.preventDefault();
    }
  }

  edit(event: InputEvent): void {
    if (this.ljPrice()) {
      const digits = this.field.value.replace(/\D/g, '');
      const price = Number(digits) / 100;
      this.value = !digits || (price === 0 && event.inputType?.startsWith('delete')) ? null : price;
      this.render(preferences().locale);
    } else {
      this.value = parseDecimal(this.field.value, this.ljDecimal());
    }
    this.onChange(this.value);
  }

  paste(event: ClipboardEvent): void {
    if (!this.ljPrice() || !event.clipboardData
      || this.field.selectionStart !== 0 || this.field.selectionEnd !== this.field.value.length) return;
    event.preventDefault();
    const price = parseDecimal(event.clipboardData.getData('text'), 2);
    if (price === null || !Number.isFinite(price)) return;
    this.value = price;
    this.render(preferences().locale);
    this.onChange(price);
  }

  blur(): void {
    this.onTouched();
    this.render(preferences().locale);
  }

  private render(locale: string): void {
    if (this.value === null) this.field.value = '';
    else if (Number.isFinite(this.value)) {
      const options = this.ljPrice()
        ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
        : { useGrouping: false, maximumFractionDigits: 20 };
      this.field.value = new Intl.NumberFormat(locale, options).format(this.value);
    }
  }
}
