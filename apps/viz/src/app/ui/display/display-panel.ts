import { ChangeDetectionStrategy, Component } from '@angular/core';

import { SettingsPanel } from '../settings/settings-panel';
import { TypeStyles } from './type-styles';

/** Stage 5 of the workflow: how nodes, links and labels look. Where they are placed is the Layout stage. */
@Component({
  selector: 'cv-display-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SettingsPanel, TypeStyles],
  template: `
    <section class="card"><cv-type-styles /></section>
    <cv-settings-panel />
  `,
})
export class DisplayPanel {}
