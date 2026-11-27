<?php

namespace App\Support;

/**
 * Higieniza a mídia de um imóvel antes de ela sair em APIs públicas (portal, compartilhamento).
 *
 * Problemas reais que este helper neutraliza (todos já apareceram como "imagem quebrada" no portal):
 *  - vídeos (.mp4...) gravados no mesmo campo das fotos: <img> não renderiza vídeo;
 *  - URLs com o host "www." do domínio .com, que não tem certificado TLS válido;
 *  - URLs http:// numa página https (conteúdo misto bloqueado);
 *  - fotos duplicadas.
 *
 * Fotos que sumiram na origem (ex.: CDN do Imobibrasil devolvendo 404) não dá para detectar aqui sem
 * custo de rede; o front descarta essas sozinho (ver client/src/lib/propertyImages.ts).
 */
class PropertyMedia
{
    private const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'avi', 'webm', 'mkv'];

    /** Hosts que existem com TLS válido apenas sem o "www.". */
    private const HOST_REWRITES = [
        'www.exclusivalarimoveis.com' => 'exclusivalarimoveis.com',
    ];

    public static function isVideo(?string $url): bool
    {
        if (!is_string($url) || $url === '') {
            return false;
        }

        $path = parse_url($url, PHP_URL_PATH);
        $extension = strtolower(pathinfo(is_string($path) ? $path : $url, PATHINFO_EXTENSION));

        return in_array($extension, self::VIDEO_EXTENSIONS, true);
    }

    /** Corrige host sem TLS e força https. Retorna null para valor vazio/inválido. */
    public static function normalizeUrl($url): ?string
    {
        if (!is_string($url)) {
            return null;
        }

        $url = trim($url);
        if ($url === '') {
            return null;
        }

        if (str_starts_with($url, 'http://')) {
            $url = 'https://' . substr($url, 7);
        } elseif (str_starts_with($url, '//')) {
            $url = 'https:' . $url;
        }

        $host = parse_url($url, PHP_URL_HOST);
        if (is_string($host) && isset(self::HOST_REWRITES[strtolower($host)])) {
            $url = preg_replace(
                '#^(https://)' . preg_quote($host, '#') . '#i',
                '$1' . self::HOST_REWRITES[strtolower($host)],
                $url
            );
        }

        return $url;
    }

    /**
     * Separa uma lista de URLs em fotos e vídeos, já normalizadas e sem duplicatas.
     *
     * @param  iterable<mixed> $urls
     * @return array{photos: string[], videos: string[]}
     */
    public static function split(iterable $urls): array
    {
        $photos = [];
        $videos = [];

        foreach ($urls as $raw) {
            $url = self::normalizeUrl($raw);
            if ($url === null) {
                continue;
            }

            if (self::isVideo($url)) {
                $videos[$url] = $url;
            } else {
                $photos[$url] = $url;
            }
        }

        return ['photos' => array_values($photos), 'videos' => array_values($videos)];
    }

    /**
     * Aplica a higienização ao array de um imóvel (campos imagem_destaque, imagens, images, photos, fotos).
     * Os vídeos saem das listas de fotos e ficam em "videos".
     */
    public static function sanitizePayload(array $data): array
    {
        $fotoRows = [];
        $fotoUrls = [];
        if (isset($data['fotos']) && is_array($data['fotos'])) {
            foreach ($data['fotos'] as $row) {
                $row = is_array($row) ? $row : (array) $row;
                $url = self::normalizeUrl($row['url'] ?? null);
                if ($url === null) {
                    continue;
                }
                $row['url'] = $url;
                $fotoRows[] = $row;
                $fotoUrls[] = $url;
            }
        }

        $imagens = isset($data['imagens']) && is_array($data['imagens']) ? $data['imagens'] : [];
        $destaque = self::normalizeUrl($data['imagem_destaque'] ?? null);

        $media = self::split(array_merge($destaque ? [$destaque] : [], $imagens, $fotoUrls));

        // Mantém as linhas de "fotos" que são imagens; o campo continua existindo para o front atual.
        $data['fotos'] = array_values(array_filter($fotoRows, fn ($row) => !self::isVideo($row['url'])));

        $data['imagens'] = self::split($imagens)['photos'];
        $data['images'] = $data['imagens'];
        $data['photos'] = $data['imagens'];
        $data['videos'] = $media['videos'];

        // A capa nunca pode ser vídeo nem URL quebrável: cai para a primeira foto utilizável.
        $data['imagem_destaque'] = ($destaque && !self::isVideo($destaque)) ? $destaque : ($media['photos'][0] ?? null);

        return $data;
    }
}
