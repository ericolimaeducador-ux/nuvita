import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { extractRequestMeta } from '../../common/http/client-ip';
import { AuthTokenPayload, Papel } from '../../../../../packages/shared/src/auth';
import { TenantRequiredGuard } from '../../common/tenancy/tenant-required.guard';
import { CurrentUser } from '../auth/presentation/decorators/current-user.decorator';
import { Roles } from '../auth/presentation/decorators/roles.decorator';
import { AuthGatesGuard } from '../auth/presentation/guards/auth-gates.guard';
import { JwtAuthGuard } from '../auth/presentation/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/presentation/guards/roles.guard';
import {
  ConsentimentoComercialContext,
  ConsentimentoComercialService,
  PacienteConsentimentoQueryDto,
  RegistrarConsentimentoComercialDto,
} from './consentimento-comercial.service';

// Direito 9: consentimento de compartilhamento comercial do paciente ostomizado. Registrar/revogar: ENFERMEIRO da clínica
// (SUPER_ADMIN passa no RolesGuard, mas o serviço recusa). Sem rota de exclusão.
@Controller('consentimentos-comercial')
@UseGuards(JwtAuthGuard, AuthGatesGuard, TenantRequiredGuard, RolesGuard)
@Roles(Papel.ENFERMEIRO)
export class ConsentimentoComercialController {
  constructor(private readonly service: ConsentimentoComercialService) {}

  @Get()
  listar(@Query() query: PacienteConsentimentoQueryDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.listar(query, contexto(request, user));
  }

  @Post()
  registrar(@Body() dto: RegistrarConsentimentoComercialDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.registrar(dto, contexto(request, user));
  }

  @Post(':id/revogar')
  revogar(@Param('id') id: string, @Query('clinicaId') clinicaId: string | undefined, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.revogar(id, clinicaId, contexto(request, user));
  }
}

function contexto(request: Request, user: AuthTokenPayload): ConsentimentoComercialContext {
  return { ...extractRequestMeta(request), user };
}
