<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Marca que `php artisan schedule:run` está sendo executado (monitorado em /api/health)
Schedule::call(function () {
    File::put(
        storage_path('framework/scheduler-health.json'),
        json_encode(['last_run_at' => now()->toIso8601String()], JSON_THROW_ON_ERROR)
    );
})->everyMinute()->name('scheduler-health');

// Migrated schedules from Lumen Console/Kernel.php
// DESLIGADOS: o Imobi Brasil foi desativado. Esses comandos usam o Imobi como fonte principal, reescreveriam
// as fotos de volta para o CDN morto (desfazendo properties:mirror-images) e mandariam para a lixeira os
// imoveis que a fonte nao listar. Reativar so depois de trocar a fonte do sync.
// Schedule::command('properties:sync')
//     ->dailyAt('03:00')
//     ->withoutOverlapping();
//
// Schedule::command('properties:ensure')
//     ->dailyAt('03:30')
//     ->withoutOverlapping();

Schedule::command('analytics:prune')
    ->daily()
    ->withoutOverlapping();

// Ads Automation schedules
Schedule::command('ads:reconcile')
    ->everyFifteenMinutes()
    ->withoutOverlapping();

Schedule::command('ads:refresh-tokens --days=10')
    ->hourly()
    ->withoutOverlapping();

Schedule::command('ads:backfill-leads --provider=google --hours=6')
    ->everySixHours()
    ->withoutOverlapping();

Schedule::command('ads:cleanup-leads')
    ->daily()
    ->withoutOverlapping();

// Gestão de Locação schedules
Schedule::command('locacao:gerar-cobrancas-mensais')
    ->monthlyOn(1, '06:00')
    ->withoutOverlapping();

Schedule::command('locacao:enviar-notificacoes')
    ->dailyAt('08:00')
    ->withoutOverlapping();

// Alertas de lead pendentes NÃO rodam por cron: são reprocessados no login da distribuidora e pelo
// botão "Reprocessar avisos" da Central de Distribuição (comando manual: leads:alert-distributor).

// Processar fila de jobs (garante resposta da IA ao WhatsApp mesmo sem worker persistente)
// Em produção, prefira um worker supervisor. Esta linha é um fallback para shared hosting.
Schedule::command('queue:work --stop-when-empty --timeout=90 --tries=2')
    ->everyMinute()
    ->withoutOverlapping()
    ->runInBackground();
