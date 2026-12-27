import { AfterViewInit, Directive, ElementRef, OnDestroy, inject, input, output } from '@angular/core';

/** Let the browser handle focus, Escape and the top layer above Ionic's
 * scrolling outlet. The owning component decides when to remove the dialog. */
@Directive({
  selector: 'dialog[appModal]',
  host: {
    '(cancel)': 'cancel($event)',
    '(pointerdown)': 'pressedOutside = outside($event)',
    '(click)': 'onClick($event)',
    '[attr.aria-busy]': 'busy()',
  },
})
export class ModalDirective implements AfterViewInit, OnDestroy {
  private readonly dialog = inject<ElementRef<HTMLDialogElement>>(ElementRef).nativeElement;
  readonly busy = input(false);
  readonly dismiss = output<void>();
  protected pressedOutside = false;

  ngAfterViewInit(): void {
    this.dialog.showModal();
  }

  ngOnDestroy(): void {
    this.dialog.close();
  }

  protected cancel(event: Event): void {
    event.preventDefault();
    if (!this.busy()) this.dismiss.emit();
  }

  protected outside(event: MouseEvent): boolean {
    if (event.target !== this.dialog) return false;
    const bounds = this.dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom;
  }

  protected onClick(event: MouseEvent): void {
    if (this.pressedOutside && this.outside(event)) this.cancel(event);
    this.pressedOutside = false;
  }
}
