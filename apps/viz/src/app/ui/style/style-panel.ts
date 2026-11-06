import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';

import { StyleProfileService } from '../../services/style-profile.service';
import { Dialog } from '../dialog/dialog';
import { SettingsPanel } from '../settings/settings-panel';
import { YamlPane } from '../yaml/yaml-pane';
import { TypeStyles } from './type-styles';

type DialogTab = 'settings' | 'yaml';

/**
 * Stage 4 of the workflow: the catalogue of styles, each one a look of the nodes, links and
 * labels. The precise settings and the yaml of a profile are in the popup of its Edit button.
 */
@Component({
  selector: 'cv-style-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog, SettingsPanel, TypeStyles, YamlPane],
  styles: `
    .profile-entry {
      display: flex;
      align-items: flex-start;
      gap: 6px;
      padding: 0;
    }
    .profile-entry.active {
      border-color: var(--accent);
    }
    .load {
      display: flex;
      flex: 1;
      flex-direction: column;
      align-items: flex-start;
      min-width: 0;
      padding: 6px 8px;
      border: 0;
      text-align: left;
      background: transparent;
    }
    .edit {
      margin: 6px 6px 0 0;
    }
    .tabs {
      display: flex;
      gap: 6px;
    }
    .tabs button.active {
      border-color: var(--accent);
    }
    .scroll {
      max-height: 66vh;
      overflow: auto;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .ok {
      color: #7bd88f;
    }
    .error {
      color: #ff8a8a;
    }
  `,
  template: `
    <div class="catalog-search">
      <h3>Styles</h3>
      <button type="button" title="Reload the list" (click)="profiles.refresh()">🔄</button>
    </div>

    @for (entry of profiles.entries(); track entry.id) {
      <div class="card profile-entry" [class.active]="profiles.applied() === entry.id">
        <button type="button" class="load" title="Set the look to this profile" [disabled]="profiles.busy()" (click)="profiles.load(entry.id)">
          <strong>{{ entry.name }}@if (profiles.applied() === entry.id) { <span class="tag">loaded</span> }</strong>
          @if (entry.description) {
            <span class="muted">{{ entry.description }}</span>
          }
        </button>
        <button type="button" class="edit" title="Precise settings and yaml of this profile" (click)="edit(entry.id)">✎ Edit</button>
      </div>
    } @empty {
      <p class="muted">
        @if (!profiles.loaded()) {
          Loading…
        } @else if (profiles.unreachable()) {
          The code-parser server is unreachable: start it with <code>just api</code>, or set its address in Settings › Server connection.
        } @else {
          No profile yet. Save the current look below.
        }
      </p>
    }

    <section class="card">
      <h3>Current look</h3>
      <div class="actions">
        <button type="button" title="Colours, shapes, sizes, labels and links in detail" (click)="customize()">⚙ Customize</button>
      </div>
      <div class="row">
        <input #name class="grow" type="text" placeholder="Name of the profile" (keydown.enter)="capture(name)" />
        <button type="button" [disabled]="profiles.busy()" title="Store the look as it is" (click)="capture(name)">Save</button>
      </div>
    </section>

    @if (!editing() && profiles.message(); as message) {
      <p [class]="message.kind">{{ message.text }}</p>
    }

    @if (editing()) {
      <cv-dialog [title]="profiles.selected() === null ? 'Style' : 'Style'" (closed)="editing.set(false)">
        @if (profiles.selected() !== null) {
          <div class="tabs">
            <button type="button" [class.active]="tab() === 'settings'" (click)="tab.set('settings')">Settings</button>
            <button type="button" [class.active]="tab() === 'yaml'" (click)="tab.set('yaml')">YAML</button>
          </div>
        }
        @if (tab() === 'settings' || profiles.selected() === null) {
          <div class="scroll">
            <section class="card"><cv-type-styles /></section>
            <cv-settings-panel />
          </div>
          @if (profiles.selected(); as id) {
            <div class="actions">
              <button type="button" class="primary" [disabled]="profiles.busy()" title="Write this look in the profile file" (click)="profiles.saveViewTo(id)">Save this look in the profile</button>
            </div>
            @if (profiles.message(); as message) {
              <p [class]="message.kind">{{ message.text }}</p>
            }
          }
        } @else {
          <cv-yaml-pane [source]="profiles" />
        }
      </cv-dialog>
    }
  `,
})
export class StylePanel {
  protected readonly profiles = inject(StyleProfileService);
  protected readonly editing = signal(false);
  protected readonly tab = signal<DialogTab>('settings');

  constructor() {
    if (!this.profiles.loaded()) void this.profiles.refresh();
  }

  /** Opens the profile in the popup, and sets the look to it so the settings shown are its own. */
  protected async edit(id: string): Promise<void> {
    await this.profiles.load(id);
    await this.profiles.select(id);
    this.tab.set('settings');
    this.editing.set(this.profiles.selected() === id);
  }

  protected customize(): void {
    this.profiles.forget();
    this.tab.set('settings');
    this.editing.set(true);
  }

  protected capture(input: HTMLInputElement): void {
    void this.profiles.capture(input.value).then(() => {
      if (this.profiles.message()?.kind === 'ok') input.value = '';
    });
  }
}
