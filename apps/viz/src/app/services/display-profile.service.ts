import { Injectable, inject } from '@angular/core';

import { type DisplayProfile, applyProfile, captureProfile } from '../core/display/display-profile';
import { ApiService } from './api.service';
import { VisualService } from './visual.service';
import { YamlCatalog } from './yaml-catalog';

/** The display profiles the server keeps as yaml files: looks of the nodes, links and labels. */
@Injectable({ providedIn: 'root' })
export class DisplayProfileService extends YamlCatalog<DisplayProfile> {
  protected readonly api = inject(ApiService).displayProfiles;
  private readonly visual = inject(VisualService);

  protected show(profile: DisplayProfile): void {
    this.visual.config.set(applyProfile(profile));
  }

  protected capturing(name: string, description: string | undefined): DisplayProfile {
    return captureProfile(name, description, this.visual.config());
  }
}
