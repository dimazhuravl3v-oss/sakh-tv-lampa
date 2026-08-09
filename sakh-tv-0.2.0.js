(function () {
    'use strict';

    /*
     * SakhTV for Lampa
     * v0.2.0
     *
     * Search: SakhTV API
     * Playback: opens the SakhTV movie page, extracts the fresh hls2/master.m3u8
     * and sends it to the native Lampa player.
     */

    var PLUGIN = {
        name: 'SakhTV',
        version: '0.2.0',
        component: 'sakh_tv',
        api: 'https://sakh.tv/api/v2',
        site: 'https://sakh.tv'
    };

    if (window.sakh_tv_lampa_v020) return;
    window.sakh_tv_lampa_v020 = true;

    var searchNetwork = new Lampa.Reguest();
    var pageNetwork = new Lampa.Reguest();

    function notify(text) {
        if (Lampa.Noty && Lampa.Noty.show) Lampa.Noty.show(text);
    }

    function decodeUrl(value) {
        var url = String(value || '');

        // JSON/HTML escaped unicode and slash entities.
        url = url
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003F/gi, '?')
            .replace(/\\u003D/gi, '=')
            .replace(/\\u002F/gi, '/')
            .replace(/\\u002f/gi, '/')
            .replace(/\\\//g, '/')
            .replace(/&amp;/gi, '&');

        return url.trim();
    }

    function absoluteUrl(url) {
        url = String(url || '').trim();

        if (!url) return '';
        if (/^https?:\/\//i.test(url)) return url;

        return PLUGIN.site + (url.charAt(0) === '/' ? '' : '/') + url;
    }

    function imageOf(item) {
        return item.cover_alt ||
            item.cover ||
            (item.covers && (item.covers['1x'] || item.covers['0.1x'])) ||
            '';
    }

    function backdropOf(item) {
        return item.backdrop_alt ||
            item.backdrop ||
            (item.backdrops && (item.backdrops['1x'] || item.backdrops['orig'])) ||
            '';
    }

    function yearOf(item) {
        return item && item.release_date ? String(item.release_date).slice(0, 4) : '';
    }

    function normalizeSearch(json) {
        var result = [];
        var movies = json && Array.isArray(json.movies) ? json.movies : [];

        movies.forEach(function (item) {
            if (!item || !item.id_alpha) return;

            var title = item.ru_title || item.origin_title || item.id_alpha;
            var year = yearOf(item);

            result.push({
                id: 'sakh_' + item.id,
                source: PLUGIN.name,
                title: title,
                original_title: item.origin_title || title,
                release_date: year,
                year: year,
                img: imageOf(item),
                backdrop: backdropOf(item),

                // This is the SakhTV page. The actual m3u8 is fetched only
                // when the user presses OK, because its token is temporary.
                url: absoluteUrl('/movie/watch/' + item.id_alpha),

                sakh_id: item.id,
                sakh_slug: item.id_alpha,
                available: item.available !== false,

                imdb_rating: Number(item.imdb_rating || 0),
                kp_rating: Number(item.kp_rating || 0),
                runtime: Number(item.runtime || 0),

                // Helps Lampa treat the item as an online playable result.
                isonline: true,
                quality: 'HLS'
            });
        });

        return result;
    }

    function decodePageText(html) {
        return String(html || '')
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003F/gi, '?')
            .replace(/\\u003D/gi, '=')
            .replace(/\\u002F/gi, '/')
            .replace(/\\u002f/gi, '/')
            .replace(/\\\//g, '/');
    }

    function extractStream(html) {
        html = decodePageText(html);

        var candidates = [];
        var m;

        /*
         * SakhTV currently serializes a video object containing:
         *   "type":"hls2"
         *   "url":"https://.../master.m3u8?..."
         *
         * Keep a generous window because the object may contain metadata
         * between type and url.
         */
        var hls2Forward =
            /"type"\s*:\s*"hls2"[\s\S]{0,12000}?"url"\s*:\s*"([^"]*master\.m3u8(?:\?[^"]*)?)"/gi;

        while ((m = hls2Forward.exec(html))) {
            candidates.push(m[1]);
        }

        var hls2Reverse =
            /"url"\s*:\s*"([^"]*master\.m3u8(?:\?[^"]*)?)"[\s\S]{0,12000}?"type"\s*:\s*"hls2"/gi;

        while ((m = hls2Reverse.exec(html))) {
            candidates.push(m[1]);
        }

        // Fallback: any SakhTV CDN master playlist.
        var cdnMaster =
            /https?:\/\/[^"'<>\\\s]*stvcdn\.org[^"'<>\\\s]*master\.m3u8(?:\?[^"'<>\\\s]*)?/gi;

        while ((m = cdnMaster.exec(html))) {
            candidates.push(m[0]);
        }

        // Also tolerate escaped slashes that survived the first pass.
        var escapedCdnMaster =
            /https?:\\?\/\\?\/[^"'<>\\\s]*stvcdn\.org[^"'<>\\\s]*master\.m3u8(?:\?[^"'<>\\\s]*)?/gi;

        while ((m = escapedCdnMaster.exec(html))) {
            candidates.push(m[0]);
        }

        for (var i = 0; i < candidates.length; i++) {
            var url = decodeUrl(candidates[i]);

            if (url.indexOf('master.m3u8') !== -1 &&
                /^https?:\/\//i.test(url)) {
                return url;
            }
        }

        return '';
    }

    function playStream(item, stream) {
        var playerItem = {
            url: stream,
            title: item.title || '',
            original_title: item.original_title || '',
            poster: item.img || '',
            backdrop: item.backdrop || '',
            quality: 'HLS',
            isonline: true,
            source: PLUGIN.name,
            timeline: {
                time: 0,
                duration: item.runtime ? Number(item.runtime) * 60 : 0,
                percent: 0
            }
        };

        console.log('[SakhTV] PLAY', stream);

        try {
            Lampa.Player.play(playerItem);
        } catch (e) {
            console.error('[SakhTV] Player.play error', e);
            notify('SakhTV: Lampa не смогла запустить поток');
        }
    }

    function resolveAndPlay(item) {
        if (!item || !item.url) {
            notify('SakhTV: нет страницы фильма');
            return;
        }

        notify('SakhTV: получаем ссылку на видео...');

        pageNetwork.timeout(15000);

        pageNetwork.native(
            item.url,
            function (html) {
                var stream = extractStream(html);

                if (!stream) {
                    console.error('[SakhTV] HLS not found on page:', item.url);
                    notify('SakhTV: видеопоток не найден');
                    return;
                }

                playStream(item, stream);
            },
            function (error) {
                console.error('[SakhTV] Movie page request failed:', error);
                notify('SakhTV: ошибка загрузки страницы фильма');
            },
            false,
            {
                dataType: 'text'
            }
        );
    }

    function addSearchSource() {
        var source = {
            title: PLUGIN.name,

            search: function (params, onComplete) {
                var query = String(params.query || '').trim();

                if (!query) {
                    onComplete([]);
                    return;
                }

                var url =
                    PLUGIN.api +
                    '/search?query=' +
                    encodeURIComponent(query);

                searchNetwork.timeout(10000);

                searchNetwork.silent(
                    url,
                    function (json) {
                        try {
                            if (typeof json === 'string') {
                                json = JSON.parse(json);
                            }

                            onComplete(normalizeSearch(json));
                        } catch (e) {
                            console.error('[SakhTV] Search JSON error:', e);
                            onComplete([]);
                        }
                    },
                    function (error) {
                        console.error('[SakhTV] Search request failed:', error);
                        onComplete([]);
                    }
                );
            },

            onCancel: function () {
                searchNetwork.clear();
            },

            params: {
                lazy: true,
                align_left: true,
                card_events: {
                    onMenu: function () {}
                }
            },

            onMore: function (params, close) {
                close();
            },

            onSelect: function (params, close) {
                close();

                var item = params && params.element;

                if (!item) {
                    notify('SakhTV: фильм не найден');
                    return;
                }

                if (item.available === false) {
                    notify('SakhTV: фильм сейчас недоступен');
                    return;
                }

                resolveAndPlay(item);
            }
        };

        Lampa.Search.addSource(source);
    }

    function registerManifest() {
        var manifest = {
            type: 'video',
            version: PLUGIN.version,
            name: PLUGIN.name,
            description: 'Поиск и просмотр фильмов с SakhTV',
            component: PLUGIN.component
        };

        try {
            /*
             * Lampa builds differ: some use an object, some an array.
             * Preserve existing plugin manifests instead of overwriting them.
             */
            if (!Lampa.Manifest) Lampa.Manifest = {};

            if (Array.isArray(Lampa.Manifest.plugins)) {
                var exists = Lampa.Manifest.plugins.some(function (p) {
                    return p && p.component === manifest.component;
                });

                if (!exists) Lampa.Manifest.plugins.push(manifest);
            } else if (
                Lampa.Manifest.plugins &&
                typeof Lampa.Manifest.plugins === 'object'
            ) {
                Lampa.Manifest.plugins[manifest.component] = manifest;
            } else {
                var box = {};
                box[manifest.component] = manifest;
                Lampa.Manifest.plugins = box;
            }
        } catch (e) {
            console.warn('[SakhTV] Manifest registration failed:', e);
        }
    }

    function startPlugin() {
        if (window.sakh_tv_lampa_started) return;
        window.sakh_tv_lampa_started = true;

        registerManifest();
        addSearchSource();

        console.log('[SakhTV] v' + PLUGIN.version + ' loaded');
    }

    if (window.appready) {
        startPlugin();
    } else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') startPlugin();
        });
    }
})();
