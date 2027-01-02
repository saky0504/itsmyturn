
import { useEffect, useState, useCallback } from 'react';
import type { LpProduct } from '../data/lpMarket';
import { supabase } from '../lib/supabase'; // Singleton import
import { decodeBadge, decodeShippingPolicy } from '../lib/offerRules';

export interface UseSupabaseAlbumResult {
    product: LpProduct | null;
    isLoading: boolean;
    error: Error | null;
    refetch: () => void;
}

export const useSupabaseAlbum = (id: string | undefined): UseSupabaseAlbumResult => {
    const [product, setProduct] = useState<LpProduct | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);
    const [trigger, setTrigger] = useState(0);

    const refetch = useCallback(() => {
        setTrigger((prev) => prev + 1);
    }, []);

    useEffect(() => {
        if (!id) {
            setProduct(null);
            setIsLoading(false);
            return;
        }

        const fetchProduct = async () => {
            setIsLoading(true);
            setError(null);

            try {
                const { data, error: dbError } = await supabase
                    .from('lp_products')
                    .select(`
                *,
                offers:lp_offers(
                    id,
                    vendor_name,
                    channel_id,
                    base_price,
                    shipping_fee,
                    url,
                    is_stock_available,
                    shipping_policy,
                    badge,
                    last_checked
                ),
                editions:lp_editions(
                    id,
                    discogs_id,
                    ean,
                    label,
                    country,
                    year,
                    format_detail
                )
            `)
                    .eq('id', id)
                    .single();

                if (dbError) throw dbError;

                if (data) {
                    setProduct(mapDbProductToAppProduct(data));
                } else {
                    setProduct(null);
                }
            } catch (err: unknown) {
                console.error('Failed to fetch album:', err);
                setError(err instanceof Error ? err : new Error('Unknown error'));
            } finally {
                setIsLoading(false);
            }
        };

        fetchProduct();
    }, [id, trigger]);

    return { product, isLoading, error, refetch };
};

interface DbOffer {
    id: string;
    vendor_name: string;
    channel_id: string;
    base_price: number;
    shipping_fee: number;
    shipping_policy: string;
    url: string;
    is_stock_available: boolean;
    last_checked: string | null;
    badge?: string;
}

interface DbEdition {
    id: string;
    discogs_id: string | null;
    ean: string | null;
    label: string;
    country: string | null;
    year: number | null;
    format_detail: string | null;
}

interface DbProduct {
    id: string;
    title: string;
    artist: string;
    cover: string;
    format: string;
    styles?: string[];
    genres?: string[];
    discogs_id: string;
    ean: string;
    description: string;
    offers?: DbOffer[];
    editions?: DbEdition[];
    created_at?: string | null;
    last_synced_at?: string | null;
    category?: string;
    sub_category?: string;
    barcode?: string;
    summary?: string;
    track_list?: {
        position: string;
        title: string;
        duration: string;
    }[] | null;
}

function mapDbProductToAppProduct(dbItem: DbProduct): LpProduct {
    return {
        id: dbItem.id,
        title: dbItem.title,
        artist: dbItem.artist,
        cover: dbItem.cover,
        category: dbItem.format || 'Vinyl', // Map 'format' from DB
        subCategory: (dbItem.styles && dbItem.styles[0]) || (dbItem.genres && dbItem.genres[0]) || '', // Map style/genre
        discogsId: dbItem.discogs_id?.startsWith('aladin-') ? null : dbItem.discogs_id,
        barcode: dbItem.ean, // Map 'ean' from DB
        summary: dbItem.description, // Map 'description' from DB
        track_list: dbItem.track_list, // Map 'track_list' from DB

        lastSyncedAt: dbItem.last_synced_at,
        createdAt: dbItem.created_at,

        color: 'Black',
        edition: 'Standard',
        country: 'EU',
        rarityIndex: 85,
        lpr: 0.12,
        last30dChange: 0,
        priceHistory: [],
        pressingNotes: '',
        listeningNotes: [],
        preferredSetups: [],
        careTips: [],
        inventoryStatus: 'in-stock',
        restockVendors: [],
        priceFloorEstimate: 0,
        priceCeilingEstimate: 0,
        recommendedPairing: { turntable: '', cartridge: '', phonoStage: '' },
        tags: [...(dbItem.genres || []), ...(dbItem.styles || [])],

        offers: (dbItem.offers || []).map((o: DbOffer) => ({
            id: o.id,
            vendorName: o.vendor_name,
            channelId: o.channel_id,
            basePrice: o.base_price,
            shippingFee: o.shipping_fee || 0,
            shippingPolicy: decodeShippingPolicy(o.shipping_policy),
            url: o.url,
            inStock: o.is_stock_available,
            lastChecked: o.last_checked || '',
            currency: 'KRW',
            badge: decodeBadge(o),
        })),

        editions: (dbItem.editions || []).map((e: DbEdition) => ({
            id: e.id,
            discogsId: e.discogs_id,
            ean: e.ean,
            label: e.label,
            country: e.country,
            year: e.year,
            formatDetail: e.format_detail,
        })),

        colorVariants: [],
        editionVariants: [],
    };
}
