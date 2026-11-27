<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

/**
 * Copia para o servidor as fotos de imóveis hospedadas fora (CDN do Imobibrasil, desativado) e troca
 * as URLs no banco pelas locais, no mesmo padrão dos uploads do CRM (uploads/properties/tenant_X/CODIGO/).
 *
 * Sem --apply só simula. É idempotente: arquivo já copiado não é baixado de novo, e URL já local não é tocada.
 * Fotos que o CDN já não serve (404) ficam como estão e são listadas em storage/logs/mirror-images-dead.txt.
 */
class MirrorExternalImagesCommand extends Command
{
    protected $signature = 'properties:mirror-images
        {--apply : Baixa as fotos e atualiza o banco (sem isso, apenas simula)}
        {--host=cdn-imobibrasil.com.br : Trecho do host das URLs a espelhar}
        {--base-url=https://exclusivalarimoveis.com : Base das URLs novas}
        {--property= : Limita a um imóvel (id)}
        {--limit=0 : Limita a quantidade de imóveis processados}';

    protected $description = 'Espelha no servidor as fotos de imóveis hospedadas em CDN externo (Imobibrasil)';

    private const EXTENSIONS = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
    ];

    private int $downloaded = 0;
    private int $reused = 0;
    private int $dead = 0;
    private int $invalid = 0;
    private int $failed = 0;
    private array $deadUrls = [];

    public function handle(): int
    {
        $apply = (bool) $this->option('apply');
        $host = strtolower((string) $this->option('host'));
        $baseUrl = rtrim((string) $this->option('base-url'), '/');
        $limit = (int) $this->option('limit');

        $query = DB::table('imo_properties')->select('id', 'tenant_id', 'codigo', 'imagens', 'imagem_destaque')->orderBy('id');
        if ($this->option('property')) {
            $query->where('id', (int) $this->option('property'));
        }

        $this->info($apply ? 'MODO APLICAR: baixando e atualizando o banco.' : 'SIMULACAO (use --apply para gravar).');

        $propertiesTouched = 0;
        $propertiesSeen = 0;

        foreach ($query->get() as $row) {
            $imagens = json_decode((string) $row->imagens, true);
            $imagens = is_array($imagens) ? $imagens : [];
            $codigo = (string) $row->codigo;

            $extraRows = $codigo !== '' ? DB::table('imoveis_imagens')->where('codigo', $codigo)->get() : collect();

            $candidates = array_merge($imagens, $row->imagem_destaque ? [$row->imagem_destaque] : [], $extraRows->pluck('url')->all());
            $external = array_values(array_unique(array_filter($candidates, fn ($url) => $this->isExternal($url, $host))));
            if (!$external) {
                continue;
            }

            $propertiesSeen++;
            if ($limit > 0 && $propertiesSeen > $limit) {
                break;
            }

            $map = [];
            foreach ($external as $oldUrl) {
                $new = $this->mirror($oldUrl, $row, $baseUrl, $apply);
                if ($new) {
                    $map[$oldUrl] = $new;
                }
            }

            if (!$apply) {
                continue;
            }

            if ($map) {
                $propertiesTouched++;
                $newImagens = array_values(array_unique(array_map(fn ($url) => $map[$url] ?? $url, $imagens)));

                $destaque = $row->imagem_destaque;
                if ($destaque && isset($map[$destaque])) {
                    $destaque = $map[$destaque];
                } elseif ($destaque && $this->isExternal($destaque, $host)) {
                    // Capa morta: usa a primeira foto já espelhada.
                    $destaque = collect($newImagens)->first(fn ($u) => !$this->isExternal($u, $host)) ?? $destaque;
                }

                DB::table('imo_properties')->where('id', $row->id)->update([
                    'imagens' => json_encode($newImagens, JSON_UNESCAPED_SLASHES),
                    'imagem_destaque' => $destaque,
                ]);

                foreach ($map as $old => $new) {
                    DB::table('imoveis_imagens')->where('url', $old)->update(['url' => $new]);
                }
            }
        }

        $this->newLine();
        $this->table(['Resultado', 'Quantidade'], [
            ['Imóveis com foto externa', $propertiesSeen],
            ['Imóveis atualizados', $propertiesTouched],
            [$apply ? 'Fotos baixadas' : 'Fotos a baixar (estimado)', $this->downloaded],
            ['Fotos já copiadas antes', $this->reused],
            ['Fotos mortas no CDN (404)', $this->dead],
            ['Arquivos que não são imagem', $this->invalid],
            ['Falhas de rede', $this->failed],
        ]);

        if ($this->deadUrls) {
            @file_put_contents(storage_path('logs/mirror-images-dead.txt'), implode(PHP_EOL, $this->deadUrls) . PHP_EOL);
            $this->warn('URLs mortas listadas em storage/logs/mirror-images-dead.txt');
        }

        return $this->failed > 0 ? self::FAILURE : self::SUCCESS;
    }

    private function isExternal($url, string $host): bool
    {
        return is_string($url) && $url !== '' && str_contains(strtolower((string) parse_url($url, PHP_URL_HOST)), $host);
    }

    /** Devolve a URL nova (local) ou null se a foto não pôde ser copiada. */
    private function mirror(string $oldUrl, object $row, string $baseUrl, bool $apply): ?string
    {
        $safeCode = preg_replace('/[^A-Za-z0-9_-]/', '_', (string) ($row->codigo ?: $row->id));
        $stem = preg_replace('/[^A-Za-z0-9_-]/', '_', pathinfo((string) parse_url($oldUrl, PHP_URL_PATH), PATHINFO_FILENAME));
        $relativeDir = "uploads/properties/tenant_{$row->tenant_id}/{$safeCode}";

        $dir = $this->resolveDir($relativeDir);
        // Já copiada em execução anterior (qualquer extensão válida)?
        foreach (self::EXTENSIONS as $ext) {
            $existing = "{$dir['path']}/imobi_{$stem}.{$ext}";
            if (is_file($existing) && filesize($existing) > 0) {
                $this->reused++;
                return "{$baseUrl}/{$dir['url_prefix']}/imobi_{$stem}.{$ext}";
            }
        }

        if (!$apply) {
            $this->downloaded++;
            return null;
        }

        try {
            $response = Http::timeout(40)->retry(2, 700, throw: false)
                ->withHeaders(['User-Agent' => 'Mozilla/5.0'])->get($oldUrl);
        } catch (\Throwable $e) {
            $this->failed++;
            $this->warn("Falha de rede: {$oldUrl} ({$e->getMessage()})");
            return null;
        }

        if ($response->status() === 404 || $response->status() === 410) {
            $this->dead++;
            $this->deadUrls[] = $oldUrl;
            return null;
        }

        if (!$response->successful()) {
            $this->failed++;
            $this->warn("HTTP {$response->status()}: {$oldUrl}");
            return null;
        }

        $body = $response->body();
        $info = @getimagesizefromstring($body);
        $ext = $info ? (self::EXTENSIONS[$info['mime']] ?? null) : null;
        if (!$ext) {
            $this->invalid++;
            $this->deadUrls[] = $oldUrl;
            return null;
        }

        if (!is_dir($dir['path']) && !@mkdir($dir['path'], 0755, true) && !is_dir($dir['path'])) {
            $this->failed++;
            $this->warn("Sem permissão para criar {$dir['path']}");
            return null;
        }

        $file = "{$dir['path']}/imobi_{$stem}.{$ext}";
        $tmp = $file . '.tmp';
        if (file_put_contents($tmp, $body) === false || !@rename($tmp, $file)) {
            @unlink($tmp);
            $this->failed++;
            return null;
        }

        $this->downloaded++;
        return "{$baseUrl}/{$dir['url_prefix']}/imobi_{$stem}.{$ext}";
    }

    /** Mesmo critério do upload do CRM: /uploads se gravável, senão /storage. */
    private function resolveDir(string $relativeDir): array
    {
        $public = public_path($relativeDir);
        $parent = dirname($public);
        if (is_dir($public) ? is_writable($public) : (is_dir($parent) ? is_writable($parent) : $this->canCreate($public))) {
            return ['path' => $public, 'url_prefix' => $relativeDir];
        }

        return ['path' => storage_path("app/public/{$relativeDir}"), 'url_prefix' => "storage/{$relativeDir}"];
    }

    private function canCreate(string $path): bool
    {
        $probe = $path;
        while (!is_dir($probe) && dirname($probe) !== $probe) {
            $probe = dirname($probe);
        }
        return is_writable($probe);
    }
}
