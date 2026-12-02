const fs = require("fs");

const API_KEY = process.env.TMDB_KEY;
const OMDB_KEY = process.env.OMDB_KEY;
const MDBLIST_KEY = process.env.MDBLIST_KEY;
const TVDB_KEY = process.env.TVDB_KEY;
const BUILD_TIMESTAMP = Date.now();

// Each run's posters live in their own folder, image/<BUILD_TIMESTAMP>/.
// Apps like Nuvio keep a catalog in memory until restarted; with a fixed URL
// such as image/movie-2.png they'd show today's #2 poster on yesterday's #2
// item. The poster generators write to whatever folder these URLs point at.
const GITHUB_PAGES =
    `https://posters-rank.vercel.app/image/${BUILD_TIMESTAMP}`;

let movieGenres = {};
let tvGenres = {};

let tvdbToken = null;
let tvdbLogoType = null;



/**
 * Load TMDB genre mappings
 */
async function loadGenres() {

    const movieResponse = await fetch(
        `https://api.themoviedb.org/3/genre/movie/list?api_key=${API_KEY}`
    );

    const movieData = await movieResponse.json();


    movieData.genres?.forEach(genre => {
        movieGenres[genre.id] = genre.name;
    });



    const tvResponse = await fetch(
        `https://api.themoviedb.org/3/genre/tv/list?api_key=${API_KEY}`
    );


    const tvData = await tvResponse.json();


    tvData.genres?.forEach(genre => {
        tvGenres[genre.id] = genre.name;
    });

}



/**
 * Convert genre IDs to names
 */
function getGenres(type, genreIds) {

    const map =
        type === "movie"
            ? movieGenres
            : tvGenres;


    return genreIds
        ?.map(id => map[id])
        .filter(Boolean)
        || [];

}



/**
 * Get clean backdrop + logo
 */
async function getImages(type, id, originalLanguage) {

    const response = await fetch(
        `https://api.themoviedb.org/3/${type}/${id}/images?api_key=${API_KEY}`
    );

    const data = await response.json();

    const cleanBackdrops =
        (data.backdrops || [])
            .filter(image => image.iso_639_1 === null);

    // Best backdrop for poster generation
    const backdrop =
        [...cleanBackdrops]
            .sort((a, b) => b.vote_average - a.vote_average)[0];
    // highest quality backdrop
    // const HDPoster =
    //     [...cleanBackdrops]
    //         .sort((a, b) => b.width - a.width)[0];

    const HDPoster =
        (data.backdrops || [])
            .filter(image => image.iso_639_1 === "en")
            .sort((a, b) => b.vote_average - a.vote_average)[0];
    // clean posters
    const backdropPoster = data.posters
        .filter(image => image.iso_639_1 === null)
        .sort((a, b) => b.vote_average - a.vote_average)[0];

    // English first, then the title's original language, then textless.
    // Logos in any other language (e.g. a Ukrainian logo for a French
    // show) are skipped — the poster shows the title as text instead.
    const logoLanguages = ["en", originalLanguage, null];

    const logo =
        (data.logos || [])
            .filter(image => logoLanguages.includes(image.iso_639_1))
            .sort((a, b) => {
                const aRank = logoLanguages.indexOf(a.iso_639_1);
                const bRank = logoLanguages.indexOf(b.iso_639_1);

                // Preferred language first
                if (aRank !== bRank) {
                    return aRank - bRank;
                }

                // Higher vote average first
                if (a.vote_average !== b.vote_average) {
                    return b.vote_average - a.vote_average;
                }

                // If score is tied, higher vote count first
                return b.vote_count - a.vote_count;
            })[0];  
    return {

        backdrop:
            backdrop?.file_path
                ? `https://image.tmdb.org/t/p/original${backdrop.file_path}`
                : null,

        backdropPoster:
            backdropPoster?.file_path
                ? `https://image.tmdb.org/t/p/original${backdropPoster.file_path}`
                : null,

        logo:
            logo?.file_path
                ? `https://image.tmdb.org/t/p/original${logo.file_path}`
                : null,
        HDPoster:
            HDPoster?.file_path
                ? `https://image.tmdb.org/t/p/original${HDPoster.file_path}`
                : null,
    };
}
/**
 * Log in to TVDB and look up the series ClearLogo artwork type id
 */
async function loadTVDB() {
    if (!TVDB_KEY) {
        console.log("Missing TVDB_KEY, using TMDB logos for series");
        return;
    }

    const loginResponse = await fetch(
        "https://api4.thetvdb.com/v4/login",
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                apikey: TVDB_KEY
            })
        }
    );

    if (!loginResponse.ok) {
        console.log(`TVDB login failed (HTTP ${loginResponse.status}), using TMDB logos for series`);
        return;
    }

    const loginData = await loginResponse.json();
    tvdbToken = loginData.data?.token ?? null;

    const typesResponse = await fetch(
        "https://api4.thetvdb.com/v4/artwork/types",
        {
            headers: {
                Authorization: `Bearer ${tvdbToken}`
            }
        }
    );

    const typesData = await typesResponse.json();

    tvdbLogoType =
        typesData.data?.find(
            type => type.recordType === "series" && type.slug === "clearlogo"
        )?.id ?? null;

    if (!tvdbLogoType) {
        console.log("TVDB ClearLogo artwork type not found, using TMDB logos for series");
    }
}

/**
 * Get a series ClearLogo from TVDB, with the same language preference
 * as TMDB logos: English, then original language, then textless
 */
async function getTVDBLogo(tvdbId) {
    if (!tvdbToken || !tvdbLogoType || !tvdbId) {
        return null;
    }

    const response = await fetch(
        `https://api4.thetvdb.com/v4/series/${tvdbId}/artworks?type=${tvdbLogoType}`,
        {
            headers: {
                Authorization: `Bearer ${tvdbToken}`
            }
        }
    );

    if (!response.ok) {
        return null;
    }

    const { data } = await response.json();

    // TVDB uses 3-letter language codes ("eng", "fra")
    const logoLanguages = ["eng", data?.originalLanguage, null];

    const logo =
        (data?.artworks || [])
            .filter(image =>
                image.type === tvdbLogoType &&
                logoLanguages.includes(image.language)
            )
            .sort((a, b) => {
                const aRank = logoLanguages.indexOf(a.language);
                const bRank = logoLanguages.indexOf(b.language);

                // Preferred language first
                if (aRank !== bRank) {
                    return aRank - bRank;
                }

                // Higher score first
                return b.score - a.score;
            })[0];

    if (!logo?.image) {
        return null;
    }

    return logo.image.startsWith("http")
        ? logo.image
        : `https://artworks.thetvdb.com${logo.image}`;
}

async function getExternalIds(type, id) {

    const response = await fetch(
        `https://api.themoviedb.org/3/${type}/${id}/external_ids?api_key=${API_KEY}`
    );

    return response.json();

}

async function getIMDbId(type, id) {

    const data = await getExternalIds(type, id);

    return data.imdb_id || null;

}
async function getIMDBRating(imdbId) {

    const response = await fetch(
        `https://www.omdbapi.com/?i=${imdbId}&apikey=${OMDB_KEY}`
    );

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();

    const imdb = data.imdbRating;

    return imdb ?? null;
}
// The rating is optional: if MDBList fails (e.g. HTTP 429 once the key's
// quota is used up), leave it out instead of failing the whole update.
async function getIMDBRating2(type, tmdbID) {
    try {
        return await fetchMDBListRating(type, tmdbID);
    } catch (error) {
        console.warn(
            `MDBList rating unavailable for ${type} ${tmdbID}:`,
            error.message
        );
        return null;
    }
}
async function fetchMDBListRating(type, tmdbID) {
    const response = await fetch(
        `https://api.mdblist.com/rating/${type}/imdb?apikey=${MDBLIST_KEY}`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                ids: [tmdbID],
                provider: "tmdb"
            })
        }
    );

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();

    console.log(data);

    return data.ratings[0]?.rating ?? null;
}
/**
 * Check movie digital release
 * TMDB release type 4 = Digital
 */
async function hasDigitalRelease(movieId) {
    const response = await fetch(
        `https://api.themoviedb.org/3/movie/${movieId}/release_dates?api_key=${API_KEY}`
    );

    const data = await response.json();

    const usRelease =
        data.results?.find(
            country =>
                country.iso_3166_1 === "US"
        );

    if (!usRelease) {
        return false;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return usRelease.release_dates.some(
        release => {
            if (release.type !== 4) {
                return false;
            }

            const releaseDate = new Date(release.release_date);
            releaseDate.setHours(0, 0, 0, 0);

            return releaseDate <= today;
        }
    );
}



/**
 * Check TV US availability
 */
async function hasUSAvailability(showId) {

    const response = await fetch(
        `https://api.themoviedb.org/3/tv/${showId}/watch/providers?api_key=${API_KEY}`
    );


    const data = await response.json();


    return !!data.results?.US;

}



/**
 * Exclude anime
 */
async function isAnime(type, id) {

    const response = await fetch(
        `https://api.themoviedb.org/3/${type}/${id}?api_key=${API_KEY}`
    );

    const data = await response.json();

    const isAnime =
        data.origin_country?.includes("JP") &&
        data.genres?.some(
            genre => genre.id === 16
        );

    const isDocumentary =
        data.genres?.some(
            genre => genre.id === 99
        );

    return isAnime || isDocumentary;
}


/**
 * Exclude sports/live events
 */
async function isSportsEvent(type, id, title) {

    const response = await fetch(
        `https://api.themoviedb.org/3/${type}/${id}?api_key=${API_KEY}&append_to_response=keywords`
    );


    const data = await response.json();


    const blockedWords = [
        "wwe",
        "wwf",
        "ufc",
        "aew",
        "wrestling",
        "boxing",
        "mma",
        "nfl",
        "nba",
        "nhl",
        "super bowl",
        "world cup",
        "formula 1",
        "f1",
        "nascar",
        "motogp",
        "live event",
        "documentary"
    ];



    const lowerTitle =
        title.toLowerCase();



    const titleMatch =
        blockedWords.some(
            word =>
                lowerTitle.includes(word)
        );



    const keywordMatch =
        data.keywords?.keywords?.some(
            keyword =>
                blockedWords.some(
                    word =>
                        keyword.name
                            .toLowerCase()
                            .includes(word)
                )
        );



    return (
        titleMatch ||
        keywordMatch
    );

}

function getReleaseInfo(data, type) {

    if (type === "movie") {
        return data.release_date
            ? data.release_date.substring(0, 4)
            : null;
    }

    if (type === "series") {

        const startYear = data.first_air_date
            ? data.first_air_date.substring(0, 4)
            : null;

        if (!startYear) {
            return null;
        }

        if (
            data.status === "Returning Series" ||
            data.status === "In Production"
        ) {
            return `${startYear}-`;
        }

        const endYear = data.last_air_date
            ? data.last_air_date.substring(0, 4)
            : null;

        if (!endYear) {
            return `${startYear}-`;
        }

        // Same year = just the year
        if (startYear === endYear) {
            return startYear;
        }

        return `${startYear}-${endYear}`;
    }

    return null;
}

/**
 * Get top movies
 */
async function getTopMovies() {

    const movies = [];

    for (let page = 1; page <= 5; page++) {

        if (movies.length >= 10) {
            break;
        }

        const response = await fetch(
            `https://api.themoviedb.org/3/trending/movie/day?api_key=${API_KEY}&page=${page}`
        );

        const data = await response.json();

        for (const movie of data.results || []) {

            if (movies.length >= 10) {
                break;
            }

            const imdbId = await getIMDbId("movie", movie.id);

            if (await isAnime("movie", movie.id)) {

                console.log(
                    "Movie skipped (anime/documentary):",
                    movie.title
                );

                continue;
            }

            if (
                await isSportsEvent(
                    "movie",
                    movie.id,
                    movie.title
                )
            ) {

                console.log(
                    "Movie skipped (sports event):",
                    movie.title
                );

                continue;
            }

            if (!(await hasDigitalRelease(movie.id))) {

                console.log(
                    "Movie skipped (no digital):",
                    movie.title
                );

                continue;
            }

            const imdbRating = await getIMDBRating2("movie", movie.id);

            const images =
                await getImages(
                    "movie",
                    movie.id,
                    movie.original_language
                );

            movies.push({

                id:
                    imdbId ?? `tmdb:${movie.id}`,

                type:
                    "movie",

                name:
                    movie.title,

                description:
                    movie.overview,

                releaseInfo:
                    movie.release_date
                        ? movie.release_date.substring(0, 4)
                        : null,

                rank:
                    movies.length + 1,

                genres:
                    getGenres(
                        "movie",
                        movie.genre_ids
                    ),

                imdbRating:
                    imdbRating,

                imdbId:
                    imdbId,

                poster:
                    `${GITHUB_PAGES}/movie-${movies.length + 1}.png`,

                tmdbPoster:
                    movie.poster_path
                        ? `https://image.tmdb.org/t/p/w500${movie.poster_path}`
                        : null,

                HDPoster:
                    images.HDPoster,

                background:
                    images.backdrop,

                backdropPoster:
                    images.backdropPoster,

                logo:
                    images.logo

            });

            console.log(
                `Movie #${movies.length}:`,
                movie.title
            );
        }
    }

    return movies;
}


/**
 * Get top series
 */
async function getTopSeries() {

    const series = [];

    const response = await fetch(
        `https://api.themoviedb.org/3/trending/tv/day?api_key=${API_KEY}`
    );

    const data = await response.json();

    for (const show of data.results || []) {

        const externalIds = await getExternalIds("tv", show.id);
        const imdbId = externalIds.imdb_id || null;

        if (series.length >= 10) {
            break;
        }

        if (await isAnime("tv", show.id)) {

            console.log(
                "Series skipped (anime):",
                show.name
            );

            continue;
        }

        if (
            await isSportsEvent(
                "tv",
                show.id,
                show.name
            )
        ) {

            console.log(
                "Series skipped (sports event):",
                show.name
            );

            continue;
        }

        if (!(await hasUSAvailability(show.id))) {

            console.log(
                "Series skipped (no US):",
                show.name
            );

            continue;
        }

        /*
         * Get full TV details so we have:
         * first_air_date
         * last_air_date
         * status
         */
        const detailsResponse = await fetch(
            `https://api.themoviedb.org/3/tv/${show.id}?api_key=${API_KEY}`
        );

        const details = await detailsResponse.json();

        const releaseInfo =
            getReleaseInfo(
                details,
                "series"
            );

        const imdbRating = await getIMDBRating2("show", show.id);

        const images =
            await getImages(
                "tv",
                show.id,
                show.original_language
            );

        const tvdbLogo =
            await getTVDBLogo(
                externalIds.tvdb_id
            );

        if (!tvdbLogo) {
            console.log(
                "No TVDB logo, using TMDB:",
                show.name
            );
        }

        series.push({

            id:
                imdbId ?? `tmdb:${show.id}`,

            type:
                "series",

            name:
                show.name,

            description:
                show.overview,

            releaseInfo:
                releaseInfo,

            rank:
                series.length + 1,

            imdbRating:
                imdbRating,

            imdbId:
                imdbId,

            genres:
                getGenres(
                    "tv",
                    show.genre_ids
                ),

            poster:
                `${GITHUB_PAGES}/series-${series.length + 1}.png`,

            HDPoster:
                images.HDPoster,

            tmdbPoster:
                show.poster_path
                    ? `https://image.tmdb.org/t/p/w500${show.poster_path}`
                    : null,

            background:
                images.backdrop,

            backdropPoster:
                images.backdropPoster,

            logo:
                tvdbLogo ?? images.logo

        });

        console.log(
            `Series #${series.length}:`,
            show.name,
            `(${releaseInfo})`
        );
    }

    return series;
}



/**
 * Save catalog
 */
function saveCatalog(path, name, metas, posterShape = "portrait") {
    const directory =
        path.substring(
            0,
            path.lastIndexOf("/")
        );

    if (!fs.existsSync(directory)) {
        fs.mkdirSync(directory, {
            recursive: true
        });
    }

    metas = metas.map(meta => ({
        ...meta,
        posterShape
    }));

    if (posterShape === "landscape") {
        metas = metas.map(meta => ({
            ...meta,
            // poster: `${GITHUB_PAGES}/landscape${meta.imdbId}.png`
            poster: `${GITHUB_PAGES}/${meta.type}-landscape${meta.rank}.png`
        }));
    }

    fs.writeFileSync(
        path,
        JSON.stringify(
            {
                name,
                updated: new Date().toISOString(),
                metas
            },
            null,
            2
        )
    );

    console.log("Saved:", path);
}
function saveLandscapeCatalog(path, name, metas) {
    const directory = path.substring(
        0,
        path.lastIndexOf("/")
    );

    if (!fs.existsSync(directory)) {
        fs.mkdirSync(directory, {
            recursive: true
        });
    }

    metas = metas.map(meta => {
        const { logo, ...rest } = meta;

        return {
            ...rest,
            // poster: `${GITHUB_PAGES}/${meta.imdbId}.png`,
            poster: `${GITHUB_PAGES}/${meta.type}-${meta.rank}.png`,
            // background: `${GITHUB_PAGES}/landscape${meta.imdbId}.png`
            background: `${GITHUB_PAGES}/${meta.type}-landscape${meta.rank}.png`
        };
    });

    fs.writeFileSync(
        path,
        JSON.stringify(
            {
                name,
                updated: new Date().toISOString(),
                metas
            },
            null,
            2
        )
    );

    console.log("Saved landscape:", path);
}
/**
 * Main
 */
async function updateCatalog() {


    if (!API_KEY) {

        throw new Error(
            "Missing TMDB_KEY"
        );

    }



    await loadGenres();

    await loadTVDB();



    const movies =
        await getTopMovies();



    const series =
        await getTopSeries();



    saveCatalog(
        "catalog/movie/movieCatalog.json",
        "TMDB Top 10 Movies Today",
        movies,
        "portrait"
    );

    saveCatalog(
        "landscape/catalog/movie/movieCatalog-landscape.json",
        "TMDB Top 10 Movies Today",
        movies,
        "landscape"
    );

    saveCatalog(
        "catalog/series/seriesCatalog.json",
        "TMDB Top 10 Series Today",
        series,
        "portrait"
    );

    saveCatalog(
        "landscape/catalog/series/seriesCatalog-landscape.json",
        "TMDB Top 10 Series Today",
        series,
        "landscape"
    );
    saveLandscapeCatalog(
        "posters-only/catalog/series/series-posters.json",
        "TMDB Top 10 Series Today",
        series,
        "landscape"
    );
    saveLandscapeCatalog(
        "posters-only/catalog/movie/movies-posters.json",
        "TMDB Top 10 Movies Today",
        movies,
        "landscape"
    );


    console.log(
        "All catalogs updated!"
    );

}



updateCatalog();
