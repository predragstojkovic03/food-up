import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { EnvironmentVariables, NodeEnv } from 'src/env.validation';
import {
  I_CONFIG_SERVICE,
  IConfigService,
} from '../application/config-service.interface';
import { I_LOGGER, ILogger } from '../application/logger.interface';
import { AccessDeniedException } from '../domain/exceptions/access-denied.exception';
import { AuthenticationException } from '../domain/exceptions/authentication.exception';
import { DomainException } from '../domain/exceptions/domain.exception';
import { EntityInstanceAlreadyExistsException } from '../domain/exceptions/entity-instance-already-exists.exception';
import { EntityInstanceNotFoundException } from '../domain/exceptions/entity-instance-not-found.exception';
import { InvalidInputDataException } from '../domain/exceptions/invalid-input-data.exception';
import { InvalidOperationException } from '../domain/exceptions/invalid-operation.exception';
import { OutdatedStateException } from '../domain/exceptions/outdated-state.exception';

@Catch(DomainException)
export class DomainExceptionFilter implements ExceptionFilter {
  private _environment: NodeEnv;

  constructor(
    @Inject(I_CONFIG_SERVICE)
    private configService: IConfigService<EnvironmentVariables, true>,
    @Inject(I_LOGGER)
    private logger: ILogger,
  ) {
    this._environment = this.configService.get('NODE_ENV');
  }

  catch(exception: DomainException, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const status = this.getStatus(exception);

    this.logger.error(
      `[${exception.constructor.name}] ${exception.message} → HTTP ${status}`,
      DomainExceptionFilter.name,
    );

    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      message: exception.message,
      path: ctx.getRequest<Request>().path,
      stack:
        this._environment === NodeEnv.Development ? exception.stack : undefined,
    });
  }

  private getStatus(exception: DomainException): number {
    if (exception instanceof AuthenticationException) {
      return HttpStatus.UNAUTHORIZED;
    }
    if (exception instanceof AccessDeniedException) {
      return HttpStatus.FORBIDDEN;
    }
    if (
      exception instanceof InvalidInputDataException ||
      exception instanceof InvalidOperationException
    ) {
      return HttpStatus.BAD_REQUEST;
    }
    if (exception instanceof EntityInstanceNotFoundException) {
      return HttpStatus.NOT_FOUND;
    }
    if (
      exception instanceof EntityInstanceAlreadyExistsException ||
      exception instanceof OutdatedStateException
    ) {
      return HttpStatus.CONFLICT;
    }
    return HttpStatus.INTERNAL_SERVER_ERROR;
  }
}
