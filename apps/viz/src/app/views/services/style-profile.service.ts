import { Injectable, inject } from '@angular/core';

import { type StyleProfile, applyProfile, captureProfile } from '../operations/style-profile';
import { ApiService } from '../../workspace/services/api.service';
import { VisualService } from './visual.service';
import { YamlCatalog } from './yaml-catalog';

/** The styles the server keeps as yaml files: looks of the nodes, links and labels. */
@Injectable({ providedIn: 'root' })
export class StyleProfileService extends YamlCatalog<StyleProfile> {
  protected readonly api = inject(ApiService).styleProfiles;
  private readonly visual = inject(VisualService);

  protected show(profile: StyleProfile): void {
    this.visual.config.set(applyProfile(profile, this.visual.config()));
  }

  protected capturing(name: string, description: string | undefined): StyleProfile {
    return captureProfile(name, description, this.visual.config());
  }
}
