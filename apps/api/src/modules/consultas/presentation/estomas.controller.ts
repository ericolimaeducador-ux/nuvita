import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { extractRequestMeta } from '../../../common/http/client-ip';
import { AuthTokenPayload, Papel } from '../../../../../../packages/shared/src/auth';
import { TenantRequiredGuard } from '../../../common/tenancy/tenant-required.guard';
import { CurrentUser } from '../../auth/presentation/decorators/current-user.decorator';
import { Roles } from '../../auth/presentation/decorators/roles.decorator';
import { AuthGatesGuard } from '../../auth/presentation/guards/auth-gates.guard';
import { JwtAuthGuard } from '../../auth/presentation/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/presentation/guards/roles.guard';
import { CorrigirEstomaDto, CreateEstomaDto } from '../application/dto/estoma.dto';
import { PacienteQueryDto } from '../application/dto/lesao.dto';
import { EstomaRequestContext, EstomasService } from '../application/estomas.service';

// Estomas do paciente (etapa 5d): conteúdo clínico SÓ do ENFERMEIRO da clínica (mesma regra da consulta e das lesões).
// SUPER_ADMIN passa no RolesGuard, mas o serviço recusa. Não há rota de status nem de exclusão: o status só muda pela
// assinatura da consulta.
@Controller('estomas')
@UseGuards(JwtAuthGuard, AuthGatesGuard, TenantRequiredGuard, RolesGuard)
@Roles(Papel.ENFERMEIRO)
export class EstomasController {
  constructor(private readonly service: EstomasService) {}

  @Post()
  criar(@Body() dto: CreateEstomaDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.criar(dto, contexto(request, user));
  }

  @Get()
  listar(@Query() query: PacienteQueryDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.listar(query, contexto(request, user));
  }

  // Antes de ':id' para não ser capturada como id.
  @Get('historico')
  historico(@Query() query: PacienteQueryDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.historico(query, contexto(request, user));
  }

  @Get(':id')
  obter(@Param('id') id: string, @Query('clinicaId') clinicaId: string | undefined, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.obter(id, clinicaId, contexto(request, user));
  }

  /** Correção versionada de tipo/permanência/construção/localização/data da cirurgia (com motivo). */
  @Patch(':id')
  corrigir(@Param('id') id: string, @Body() dto: CorrigirEstomaDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.corrigir(id, dto, contexto(request, user));
  }
}

function contexto(request: Request, user: AuthTokenPayload): EstomaRequestContext {
  return { ...extractRequestMeta(request), user };
}
