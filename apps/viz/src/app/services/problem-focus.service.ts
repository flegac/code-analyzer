import { Injectable, inject } from '@angular/core';

import type { Subject } from '../core/problems/report';
import { CameraService } from './camera.service';
import { GraphService } from './graph.service';

/** Brings what a design problem is about into view: its node, or the two ends of its link. */
@Injectable({ providedIn: 'root' })
export class ProblemFocusService {
  private readonly graphs = inject(GraphService);
  private readonly camera = inject(CameraService);

  /** Selects the node (the user, for a link) and aims the camera at it, or at the middle of the link. False when it is not in the view. */
  focus(subject: Subject): boolean {
    if (subject.kind === 'node') {
      const node = this.graphs.findNode(subject.id);
      if (!node) return false;
      this.graphs.select(node);
      this.camera.focusOn(node);
      return true;
    }
    const user = this.graphs.findNode(subject.source);
    const used = this.graphs.findNode(subject.target);
    if (!user || !used) return false;
    this.graphs.select(user);
    const middle = { x: (user.x + used.x) / 2, y: (user.y + used.y) / 2, z: (user.z + used.z) / 2 };
    const reach = Math.hypot(user.x - used.x, user.y - used.y, user.z - used.z) / 2;
    this.camera.fitSphere(middle, Math.max(reach, MIN_REACH));
    return true;
  }
}

/** A link between two nodes that touch is still looked at from a little way off. */
const MIN_REACH = 12;
