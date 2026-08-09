(function () {
    'use strict';

    /*
     * SakhTV for Lampa
     * v0.1.0
     *
     * Search: https://sakh.tv/api/v2/search?query=
     * Playback: extracts fresh hls2/master.m3u8 from the SakhTV movie page.
     *
     * No SakhTV login/password is stored here.
     */

    var API = 'https://sakh.tv/api/v2';
    var SITE = 'https://sakh.tv';
    var SOURCE_NAME = 'SakhTV';
    var network = new Lampa.Reguest();

    function escUrl(value) {
        return String(value || '')
            .replace(/\\u0026/g, '&')
            .replace(/\\u002F/g, '/')
            .replace(/\\\//g, '/')
            .replace(/&amp;/g, '&')
            .trim();
    }

    function absoluteUrl(url) {
        if (!url) return '';
        if (/^https?:\/\//i.test(url)) return url;
        return SITE + (url.charAt(0) === '/' ? '' : '/') + url;
    }

    function getImage(item) {
        return item.cover_alt || item.cover || (item.covers && item.covers['1x']) || '';
    }

    function getBackdrop(item) {
        return item.backdrop_alt || item.backdrop || (item.backdrops && item.backdrops['1x']) || '';
    }

    function getYear(item) {
        if (!item.release_date) return '';
        return String(item.release_date).slice(0, 4);
    }

    function normalizeSearch(json) {
        var rows = [];
        var movies = json && Array.isArray(json.movies) ? json.movies : [];

        movies.forEach(function (item) {
            if (!item || !item.id_alpha) return;

            rows.push({
                id: 'sakh_' + item.id,
                source: SOURCE_NAME,
                title: item.ru_title || item.origin_title || item.id_alpha,
                original_title: item.origin_title || item.ru_title || '',
                release_date: getYear(item),
                year: getYear(item),
                img: getImage(item),
                backdrop: getBackdrop(item),
                url: absoluteUrl('/movie/watch/' + item.id_alpha),
                sakh_id: item.id,
                sakh_slug: item.id_alpha,
                sakh_link: item.link,
                available: item.available !== false,
                imdb_rating: item.imdb_rating || 0,
                kp_rating: item.kp_rating || 0,
                runtime: item.runtime || 0
            });
        });

        return rows;
    }

    /*
     * SakhTV puts the video data into the movie page.
     * We look for the hls2 object and its URL instead of hard-coding
     * a temporary st/e token.
     */
    function extractStream(html) {
        html = String(html || '');

        var candidates = [];

        // Normal HTML/JS string form.
        var re1 = /"type"\s*:\s*"hls2"[\s\S]{0,8000}?"url"\s*:\s*"([^"]+\.m3u8(?:\?[^"]*)?)"/gi;
        var m;

        while ((m = re1.exec(html))) {
            candidates.push(escUrl(m[1]));
        }

        // URL may occur before type in the serialized object.
        var re2 = /"url"\s*:\s*"([^"]+\.m3u8(?:\?[^"]*)?)"[\s\S]{0,8000}?"type"\s*:\s*"hls2"/gi;

        while ((m = re2.exec(html))) {
            candidates.push(escUrl(m[1]));
        }

        // Last-resort: find any master.m3u8 containing the SakhTV CDN host.
        var re3 = /https?:\\?\/\\?\/[^"'\\\s]+stvcdn\.org[^"'\\\s]+master\.m3u8(?:\?[^"'\\\s]+)?/gi;

        while ((m = re3.exec(html))) {
            candidates.push(escUrl(m[0]));
        }

        // Decode JSON-style unicode escapes.
        candidates = candidates.map(function (url) {
            return url
                .replace(/\\u0026/gi, '&')
                .replace(/\\u003F/gi, '?')
                .replace(/\\u003D/gi, '=')
                .replace(/\\u002F/gi, '/');
        });

        // Remove duplicates and malformed entries.
        var unique = [];
        candidates.forEach(function (url) {
            if (!url || url.indexOf('.m3u8') === -1) return;
            if (unique.indexOf(url) === -1) unique.push(url);
        });

        return unique[0] || '';
    }

    function playMovie(item) {
        if (!item || !item.url) {
            Lampa.Noty.show('SakhTV: нет ссылки на фильм');
            return;
        }

        Lampa.Noty.show('SakhTV: получаем ссылку на видео...');

        network.silent(
            item.url,
            function (html) {
                var stream = extractStream(html);

                if (!stream) {
                    Lampa.Noty.show('SakhTV: не удалось найти видеопоток');
                    console.warn('[SakhTV] HLS stream not found:', item.url);
                    return;
                }

                var playerItem = {
                    url: stream,
                    title: item.title,
                    original_title: item.original_title,
                    poster: item.img,
                    timeline: 0,
                    duration: item.runtime ? Number(item.runtime) * 60 : 0,
                    quality: 'HLS',
                    isonline: true,
                    source: SOURCE_NAME
                };

                console.log('[SakhTV] Playing:', stream);
                Lampa.Player.play(playerItem);
            },
            function () {
                Lampa.Noty.show('SakhTV: ошибка загрузки страницы фильма');
            }
        );
    }

    function addSearchSource() {
        var source = {
            title: SOURCE_NAME,

            search: function (params, onComplete) {
                var query = String(params.query || '').trim();

                if (!query) {
                    onComplete([]);
                    return;
                }

                var url = API + '/search?query=' + encodeURIComponent(query);

                network.silent(
                    url,
                    function (json) {
                        try {
                            if (typeof json === 'string') {
                                json = JSON.parse(json);
                            }

                            onComplete(normalizeSearch(json));
                        } catch (e) {
                            console.error('[SakhTV] Search parse error:', e);
                            onComplete([]);
                        }
                    },
                    function () {
                        console.error('[SakhTV] Search request failed:', url);
                        onComplete([]);
                    }
                );
            },

            onCancel: function () {
                network.clear();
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
                playMovie(params.element);
            }
        };

        Lampa.Search.addSource(source);
    }

    function startPlugin() {
        if (window.sakh_tv_lampa_plugin) return;
        window.sakh_tv_lampa_plugin = true;

        addSearchSource();

        Lampa.Manifest.plugins = {
            type: 'video',
            version: '0.1.0',
            name: 'SakhTV',
            description: 'SakhTV source for Lampa'
        };

        console.log('[SakhTV] Plugin loaded');
    }

    if (window.appready) {
        startPlugin();
    } else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') startPlugin();
        });
    }
})();
