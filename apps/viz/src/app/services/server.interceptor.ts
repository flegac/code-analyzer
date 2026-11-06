import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';

import { ServerService } from './server.service';

/** The API paths of the viewer are relative (`api/...`): they go to the server chosen in the settings. */
export const serverInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('api/')) return next(request);
  return next(request.clone({ url: inject(ServerService).resolve(request.url) }));
};
