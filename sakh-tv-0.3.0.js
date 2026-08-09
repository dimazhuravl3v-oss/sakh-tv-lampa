/* SakhTV for Lampa
 * v0.3.0
 * Архитектура источника по модели online_mod.js:
 * Manifest -> onContextMenu -> onContextLauch -> fresh HLS -> Lampa.Player
 */
(function () {
    'use strict';

    if (window.sakhtv_plugin_loaded) return;
    window.sakhtv_plugin_loaded = true;

    var VERSION = '0.3.0';
    var API = 'https://sakh.tv/api/v2';
    var SITE = 'https://sakh.tv';
    var loading = false;

    function log() {
        try {
            var args = Array.prototype.slice.call(arguments);
            args.unshift('[SakhTV]');
            console.log.apply(console, args);
        } catch (e) {}
    }

    function notify(text) {
        if (Lampa.Noty && Lampa.Noty.show) Lampa.Noty.show(text);
    }

    function esc(s) {
        return (s || '').toString().replace(/[&<>"']/g, function (c) {
            return {
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;'
            }[c];
        });
    }

    function normalizeText(s) {
        return (s || '')
            .toString()
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/[^a-zа-я0-9]+/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function request(url, success, error) {
        var network = new Lampa.Reguest();
        network.timeout(15000);
        network.native(url, function (data) {
            success(data);
        }, function (a, b) {
            log('request error', url, a, b);
            if (error) error(a, b);
        }, false, {
            dataType: 'text'
        });
        return network;
    }

    function parseJSON(text) {
        if (!text) return null;
        if (typeof text === 'object') return text;
        try {
            return JSON.parse(text);
        } catch (e) {
            try {
                return Lampa.Arrays.decodeJson(text, null);
            } catch (e2) {
                return null;
            }
        }
    }

    function apiSearch(query, success, error) {
        var url = API + '/search?query=' + encodeURIComponent(query);
        log('search', url);

        request(url, function (raw) {
            var data = parseJSON(raw);
            if (!data) {
                log('bad search response');
                if (error) error();
                return;
            }
            success(data);
        }, error);
    }

    function scoreResult(item, title, originalTitle, year) {
        var wanted = normalizeText(title);
        var original = normalizeText(originalTitle);
        var ru = normalizeText(item.ru_title);
        var en = normalizeText(item.origin_title);
        var score = 0;

        if (wanted && ru === wanted) score += 100;
        if (wanted && en === wanted) score += 95;
        if (original && en === original) score += 100;
        if (original && ru === original) score += 90;

        if (wanted && ru.indexOf(wanted) !== -1) score += 35;
        if (original && en.indexOf(original) !== -1) score += 30;

        var itemYear = (item.release_date || '').toString().substring(0, 4);
        if (year && itemYear === year.toString()) score += 30;

        if (item.imdb_rating) score += Math.min(parseFloat(item.imdb_rating) || 0, 10);
        return score;
    }

    function findMovie(title, originalTitle, year, success, error) {
        apiSearch(title || originalTitle, function (data) {
            var movies = data.movies || [];
            if (!movies.length && originalTitle && originalTitle !== title) {
                apiSearch(originalTitle, function (data2) {
                    choose(data2.movies || [], title, originalTitle, year, success, error);
                }, error);
                return;
            }
            choose(movies, title, originalTitle, year, success, error);
        }, error);
    }

    function choose(movies, title, originalTitle, year, success, error) {
        if (!movies.length) {
            if (error) error('Фильм не найден на SakhTV');
            return;
        }

        movies.sort(function (a, b) {
            return scoreResult(b, title, originalTitle, year) -
                   scoreResult(a, title, originalTitle, year);
        });

        var item = movies[0];
        if (!item || !item.id_alpha) {
            if (error) error('Не удалось определить фильм SakhTV');
            return;
        }

        log('matched', item.ru_title, item.id_alpha, item.available);
        success(item);
    }

    function decodePage(text) {
        text = text || '';
        // В исходнике SakhTV JSON встречается как escaped JSON.
        return text
            .replace(/\\u002F/gi, '/')
            .replace(/\\u003A/gi, ':')
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003D/gi, '=')
            .replace(/&amp;/gi, '&')
            .replace(/\\\//g, '/');
    }

    function extractHls(text) {
        var body = decodePage(text);
        var urls = [];
        var m;

        // Основной вариант: "type":"hls2" ... "url":"...master.m3u8..."
        var re1 = /"type"\s*:\s*"hls2"[\s\S]{0,2500}?"url"\s*:\s*"([^"]+master\.m3u8[^"]*)"/gi;
        while ((m = re1.exec(body))) {
            urls.push(m[1]);
        }

        // Если порядок полей другой.
        var re2 = /"url"\s*:\s*"([^"]+master\.m3u8[^"]*)"[\s\S]{0,1200}?"type"\s*:\s*"hls2"/gi;
        while ((m = re2.exec(body))) {
            urls.push(m[1]);
        }

        // Запасной вариант — просто найти все master.m3u8 в HTML.
        var re3 = /https?:\/\/[^"'\\\s<>]+master\.m3u8(?:\?[^"'\\\s<>]*)?/gi;
        while ((m = re3.exec(body))) {
            urls.push(m[0]);
        }

        // Декодируем JSON escaping и убираем дубли.
        var result = [];
        urls.forEach(function (url) {
            try {
                url = JSON.parse('"' + url.replace(/"/g, '\\"') + '"');
            } catch (e) {}
            url = url.replace(/\\u002F/gi, '/').replace(/\\u0026/gi, '&');
            if (url.indexOf('http') === 0 && url.indexOf('.m3u8') !== -1 &&
                result.indexOf(url) === -1) {
                result.push(url);
            }
        });

        return result;
    }

    function getMoviePage(movie, success, error) {
        var url = SITE + '/movie/watch/' + movie.id_alpha;
        log('movie page', url);

        request(url, function (html) {
            var hls = extractHls(html);
            log('HLS found', hls.length, hls);

            if (!hls.length) {
                if (error) error('SakhTV: HLS-поток не найден');
                return;
            }

            success({
                url: hls[0],
                urls: hls,
                movie: movie,
                page: url
            });
        }, error);
    }

    function playStream(stream, object) {
        var element = {
            url: stream.url,
            file: stream.url,
            title: object.title || stream.movie.ru_title || stream.movie.origin_title || 'SakhTV',
            quality: 'HLS',
            timeline: {
                start: 0,
                end: 0,
                duration: 0
            },
            movie: object
        };

        log('play', element.url);

        try {
            Lampa.Player.play(element);
        } catch (e) {
            log('Player.play error', e);
            notify('SakhTV: ошибка запуска плеера');
        }
    }

    function start(object) {
        if (loading) return;

        loading = true;
        notify('SakhTV: получаем ссылку на видео…');

        var title = object.title || object.name || object.original_title || '';
        var original = object.original_title || object.original_name || '';
        var year = '';

        if (object.release_date) year = object.release_date.toString().substring(0, 4);
        if (!year && object.release_year) year = object.release_year;

        log('start', title, original, year);

        findMovie(title, original, year, function (movie) {
            if (movie.available === false) {
                log('movie marked unavailable, trying page anyway');
            }

            getMoviePage(movie, function (stream) {
                loading = false;
                playStream(stream, object);
            }, function (msg) {
                loading = false;
                notify(msg || 'SakhTV: не удалось получить поток');
            });
        }, function (msg) {
            loading = false;
            notify(msg || 'SakhTV: ошибка поиска');
        });
    }

    function init() {
        if (!Lampa || !Lampa.Manifest) return;

        var manifest = {
            type: 'video',
            version: VERSION,
            name: 'SakhTV ' + VERSION,
            description: 'Просмотр фильмов с SakhTV',
            component: 'sakhtv',

            onContextMenu: function (object) {
                return {
                    name: 'SakhTV',
                    description: 'Смотреть на SakhTV'
                };
            },

            onContextLauch: function (object) {
                start(object);
            }
        };

        Lampa.Manifest.plugins = manifest;

        // Дополнительная кнопка непосредственно в карточке фильма.
        var button =
            '<div class="full-start__button selector view--sakhtv" ' +
            'data-subtitle="SakhTV">' +
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" ' +
            'width="24" height="24" style="fill:currentColor">' +
            '<path d="M8 5v14l11-7z"/>' +
            '</svg>' +
            '<span>SakhTV</span>' +
            '</div>';

        Lampa.Listener.follow('full', function (e) {
            if (e.type !== 'complite') return;

            var render = e.object && e.object.activity && e.object.activity.render
                ? e.object.activity.render()
                : null;

            if (!render || render.find('.view--sakhtv').length) return;

            var btn = $(Lampa.Lang.translate(button));

            btn.on('hover:enter', function () {
                start(e.data.movie);
            });

            var anchor = render.find('.view--torrent');
            if (anchor.length) anchor.after(btn);
            else render.find('.full-start__buttons').append(btn);
        });

        log('loaded', VERSION);
    }

    if (window.appready) init();
    else Lampa.Listener.follow('app', function (e) {
        if (e.type === 'ready') init();
    });

})();
