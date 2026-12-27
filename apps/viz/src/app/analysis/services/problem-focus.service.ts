import { Injectable, inject } from '@angular/core';

import { isFollowed } from '../../architecture/operations/follow';
import type { CodeNode } from '../../graph/model/code-graph';
import type { Subject } from '../operations/report';
import { subjectEnds } from '../operations/subject-label';
import { CameraService } from '../../scene/services/camera.service';
import { CodeService } from '../../workspace/services/code.service';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { ViewsService } from '../../views/services/views.service';

/** Brings what a design problem is about into view: its node, or the two ends of its link. */
@Injectable({ providedIn: 'root' })
export class ProblemFocusService {
  private readonly graphs = inject(GraphService);
  private readonly camera = inject(CameraService);

  private readonly physics = inject(PhysicsService);
  private readonly views = inject(ViewsService);
  private readonly code = inject(CodeService);

  /** Selects the node (the user, for a link) and aims the camera at it, or at the middle of the link. False when it is not in the view. */
  focus(subject: Subject): boolean {
    if (this.physics.drawing()) return this.read(subjectEnds(subject)[0]);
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

  /** On a drawing there is no node to aim at: the code is opened, and the usages shown for what has some. */
  private read(id: string): boolean {
    const node = this.graphs.findNode(id);
    if (!node) return false;
    const kind = node.read<CodeNode['kind']>('kind');
    if (kind && isFollowed(kind)) this.views.select(id);
    this.code.open(id);
    return true;
  }

  /** Brings what several problems are about into view together: the sphere round their nodes. False when none is in the view. */
  focusAll(subjects: readonly Subject[]): boolean {
    const nodes = [...new Set(subjects.flatMap(subjectEnds))].flatMap((id) => this.graphs.findNode(id) ?? []);
    if (nodes.length === 0) return false;
    const sum = nodes.reduce((total, node) => ({ x: total.x + node.x, y: total.y + node.y, z: total.z + node.z }), { x: 0, y: 0, z: 0 });
    const middle = { x: sum.x / nodes.length, y: sum.y / nodes.length, z: sum.z / nodes.length };
    const reach = Math.max(...nodes.map((node) => Math.hypot(node.x - middle.x, node.y - middle.y, node.z - middle.z)));
    this.camera.fitSphere(middle, Math.max(reach, MIN_REACH));
    return true;
  }

  /** Dims every node but these ones, so that what a problem is about stands out. */
  highlight(ids: Iterable<string>): void {
    this.graphs.highlighted.set(new Set(ids));
  }

  clearHighlight(): void {
    this.graphs.highlighted.set(new Set());
  }
}

/** A link between two nodes that touch is still looked at from a little way off. */
const MIN_REACH = 12;
