import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs';

import { AuthService } from './auth.service';
import { ServerService } from './server.service';

/**
 * The API paths of the viewer are relative (`api/...`): they go to the server chosen in the settings, with its session
 * cookie. A session that ended shows the sign-in again.
 */
export const serverInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('api/')) return next(request);
  const about = request.url.startsWith('api/auth/');
  const auth = about ? null : inject(AuthService);
  return next(request.clone({ url: inject(ServerService).resolve(request.url), withCredentials: true })).pipe(
    tap({
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse && error.status === 401) void auth?.refresh();
      },
    }),
  );
};
