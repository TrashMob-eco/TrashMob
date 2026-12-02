import { Link } from 'react-router';
import toNumber from 'lodash/toNumber';
import { AzureSearchLocationInput, SearchLocationOption } from '@/components/Map/AzureSearchLocationInput';
import { EventsMap } from '@/components/events/event-map';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { GetFilteredEvents, GetFilteredEvents_Params } from '@/services/events';
import { cn } from '@/lib/utils';
import { Select, SelectContent, SelectItemAlt, SelectTrigger, SelectValue } from '@/components/ui/select';
import { List, Map, Plus, Pencil, Trash2 } from 'lucide-react';
import { useGetDefaultMapCenter } from '@/hooks/useGetDefaultMapCenter';
import { ReverseGeocode } from '@/services/maps';
import { GetAllEventsBeingAttendedByUser } from '@/services/events';
import { GetNotCancelledLitterReports } from '@/services/litter-report';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { litterReportColors } from '@/components/litterreports/litter-report-pin';
import { EVENT_CREATION_CLOSED } from '@/config/orgShutdown';

import { EventList } from '@/components/events/event-list';
import { useLogin } from '@/hooks/useLogin';
import {
    getCompletedTimeranges,
    getAllUpcomingTimerange,
    getUpcomingTimeranges,
    getLastDaysTimerange,
    getLastMonthsTimerange,
    getAllCompletedTimerange,
} from './utils/timerange';
import { LitterReportStatusEnum } from '@/components/Models/LitterReportStatus';

enum EventStatusFilter {
    UPCOMING = 'upcoming',
    COMPLETED = 'completed',
    CANCELED = 'canceled',
}

interface EventSectionProps {}

/** Event List */
const useGetFilteredEvents = (params: GetFilteredEvents_Params) => {
    return useQuery({
        queryKey: GetFilteredEvents(params).key,
        queryFn: GetFilteredEvents(params).service,
        select: (res) => res.data?.items || [],
    });
};

export const EventSection = (props: EventSectionProps) => {
    const { isUserLoaded, currentUser } = useLogin();
    const geoDefaultCenter = useGetDefaultMapCenter();
    const defaultMapCenter = useMemo(
        () =>
            isUserLoaded && currentUser.latitude != null && currentUser.longitude != null
                ? { lat: currentUser.latitude, lng: currentUser.longitude }
                : geoDefaultCenter,
        [isUserLoaded, currentUser.latitude, currentUser.longitude, geoDefaultCenter],
    );

    /** Statuses */
    const statuses = [
        { value: EventStatusFilter.UPCOMING, label: 'Upcoming' },
        { value: EventStatusFilter.COMPLETED, label: 'Completed' },
    ];

    /** Filter Parameters */
    const [selectedStatuses, setSelectedStatuses] = useState<string>(EventStatusFilter.UPCOMING);

    // Default timerange is This weekend
    const [selectedTimeRange, setSelectedTimeRange] = useState<string>(getAllUpcomingTimerange());

    const [selectedLocation, setSelectedLocation] = useState<SearchLocationOption>();
    const [view, setView] = useState<string>('map');
    const [showLitterReports, setShowLitterReports] = useState<boolean>(false);
    const [litterStatusFilter, setLitterStatusFilter] = useState<string>('all');
    const [litterDateFilter, setLitterDateFilter] = useState<string>(getAllCompletedTimerange());

    /** Litter Reports for Map */
    const { data: litterReports } = useQuery({
        queryKey: GetNotCancelledLitterReports().key,
        queryFn: GetNotCancelledLitterReports().service,
        select: (res) => res.data,
        enabled: showLitterReports,
    });

    const litterStatusOptions = [
        { value: 'all', label: 'All Statuses' },
        { value: String(LitterReportStatusEnum.New), label: 'New' },
        { value: String(LitterReportStatusEnum.Assigned), label: 'Assigned' },
        { value: String(LitterReportStatusEnum.Cleaned), label: 'Cleaned' },
    ];

    const litterDateOptions = [
        { value: getLastDaysTimerange(7), label: 'Last 7 days' },
        { value: getLastDaysTimerange(30), label: 'Last 30 days' },
        { value: getLastDaysTimerange(90), label: 'Last 90 days' },
        { value: getLastMonthsTimerange(6), label: 'Last 6 months' },
        { value: getLastMonthsTimerange(12), label: 'Last year' },
        { value: getAllCompletedTimerange(), label: 'All time' },
    ];

    const filteredLitterReports = useMemo(() => {
        if (!litterReports) return [];
        const [lrStart, lrEnd] = litterDateFilter.split('|');
        return litterReports.filter((report) => {
            if (litterStatusFilter !== 'all' && report.litterReportStatusId !== Number(litterStatusFilter))
                return false;
            if (report.createdDate) {
                const created = new Date(report.createdDate);
                if (created < new Date(lrStart) || created > new Date(lrEnd)) return false;
            }
            return true;
        });
    }, [litterReports, litterStatusFilter, litterDateFilter]);

    /** Time Ranges */
    const timeRangeOptions =
        selectedStatuses === EventStatusFilter.UPCOMING ? getUpcomingTimeranges() : getCompletedTimeranges();

    /** Event List */
    const [startDate, endDate] = selectedTimeRange.split('|');
    const { data: events } = useGetFilteredEvents({ startDate, endDate, city: selectedLocation?.address.municipality });

    // Load and add user's attendance to events
    const { data: myAttendanceList } = useQuery({
        queryKey: GetAllEventsBeingAttendedByUser({ userId: currentUser.id }).key,
        queryFn: GetAllEventsBeingAttendedByUser({ userId: currentUser.id }).service,
        select: (res) => res.data,
    });

    const eventsWithAttendance = (events || []).map((event) => {
        const isAttending: boolean = (myAttendanceList || []).some((ev) => ev.id === event.id);
        return { ...event, isAttending };
    });

    /**
     * Side Effect
     */
    // Side Effect 1: Reverse Search City from lat,lng.
    // Key on scalar lat/lng — not the defaultMapCenter object — so an
    // async browser-geolocation resolve (which produces a new useMemo
    // object with unchanged user coords) does not re-fire this effect
    // and clobber a location the user just picked from the search box.
    const centerLat = defaultMapCenter.lat;
    const centerLng = defaultMapCenter.lng;
    useEffect(() => {
        ReverseGeocode()
            .service({
                lat: centerLat,
                long: centerLng,
            })
            .then((response) => {
                const result = response.data.addresses[0];
                const [lat, lon] = result.position.split(',').map(toNumber);
                const location = {
                    id: result.id,
                    displayAddress: result.address.freeformAddress,
                    address: result.address,
                    position: { lat, lon },
                };
                setSelectedLocation(location);
            });
    }, [centerLat, centerLng]);

    // Side Effect 2: When eventStatusFilter change, set timeRangeOption accordingly
    useEffect(() => {
        if (selectedStatuses === EventStatusFilter.COMPLETED) {
            setSelectedTimeRange(getLastDaysTimerange(90));
        } else {
            setSelectedTimeRange(getAllUpcomingTimerange());
        }
    }, [selectedStatuses]);

    /**
     * Events
     */
    const handleSelectSearchLocation = useCallback(async (location: SearchLocationOption) => {
        setSelectedLocation(location);
    }, []);

    return (
        <section id='events' className='bg-[#FCFBF8]'>
            <div className='container py-20!'>
                <div className='flex flex-col gap-2'>
                    <div className='flex flex-col md:flex-row items-center gap-4 relative'>
                        <h3 className='my-0 font-semibold'>Events near</h3>
                        <div className='relative z-10 h-[60px]'>
                            <AzureSearchLocationInput
                                entityType={['Municipality']}
                                placeholder={selectedLocation ? selectedLocation.address.municipality : 'Location ...'}
                                // overflow-visible! overrides shadcn Command's default
                                // overflow-hidden so the dropdown isn't clipped by the
                                // 60px fixed-height wrapper above.
                                className='rounded-none! border-none! shadow-none! bg-transparent! overflow-visible!'
                                // absolute-position the dropdown so it overlays content
                                // below the input instead of trying to expand inside the
                                // 60px flex-column parent (which had 0 room for it).
                                listClassName='absolute top-full left-0 z-20 rounded-lg! border md:min-w-[200px] shadow-md bg-card mt-2!'
                                renderInput={(inputProps) => (
                                    <div className='w-fit flex flex-row items-center'>
                                        <input
                                            type='text'
                                            {...inputProps}
                                            className='w-72 text-primary placeholder:text-primary/50 font-semibold text-4xl mb-0 py-2! border-b-4 border-primary bg-[#FCFBF8] outline-hidden'
                                        />
                                        <Pencil className='w-8! h-8! text-white fill-primary' />
                                    </div>
                                )}
                                onSelectLocation={handleSelectSearchLocation}
                            />
                        </div>
                        <div className='grow flex justify-end'>
                            {EVENT_CREATION_CLOSED ? (
                                <Button className='md:flex' disabled title='Event creation is closed'>
                                    <Plus /> Create Event
                                </Button>
                            ) : (
                                <Button asChild className='md:flex'>
                                    <Link to='/events/create'>
                                        <Plus /> Create Event
                                    </Link>
                                </Button>
                            )}
                        </div>
                    </div>
                    <div className='py-4'>
                        <Tabs
                            defaultValue={selectedStatuses}
                            onValueChange={setSelectedStatuses}
                            className='w-full rounded-none bg-transparent p-0'
                        >
                            <TabsList className='bg-transparent gap-2 w-full justify-center md:w-auto md:justify-start '>
                                {statuses.map((status) => (
                                    <TabsTrigger
                                        key={status.value}
                                        value={status.value}
                                        className={cn(
                                            'relative px-2! h-9 rounded-[2px] border-b-2 border-b-transparent bg-transparent font-semibold text-muted-foreground shadow-none transition-none',
                                            "after:content-[''] after:w-0 after:h-0.5 after:absolute after:left-0 after:-bottom-3",
                                            'data-[state=active]:after:bg-[#005B4C] data-[state=active]:after:w-full',
                                            'data-[state=active]:bg-[#B0CCC8]! data-[state=active]:text-foreground',
                                            'transition-all duration-300 ease-in-out',
                                            'after:transition-all after:duration-300 after:ease-in-out',
                                        )}
                                    >
                                        {status.label}
                                    </TabsTrigger>
                                ))}
                            </TabsList>
                        </Tabs>
                    </div>
                    <div className='flex flex-row gap-4 mb-2'>
                        <Select value={selectedTimeRange} onValueChange={setSelectedTimeRange}>
                            <SelectTrigger className='w-48'>
                                <SelectValue placeholder='Time' />
                            </SelectTrigger>
                            <SelectContent>
                                {timeRangeOptions.map((timeRange) => (
                                    <SelectItemAlt key={timeRange.value} value={timeRange.value}>
                                        {timeRange.label}
                                    </SelectItemAlt>
                                ))}
                            </SelectContent>
                        </Select>

                        <div className='flex-1' />

                        {/* Litter Reports Toggle + Filters - only shown in map view */}
                        {view === 'map' && (
                            <div className='flex items-center gap-2'>
                                <Checkbox
                                    id='show-litter-reports'
                                    checked={showLitterReports}
                                    onCheckedChange={(checked) => setShowLitterReports(checked === true)}
                                />
                                <Label
                                    htmlFor='show-litter-reports'
                                    className='text-sm font-medium cursor-pointer flex items-center gap-1'
                                >
                                    <Trash2 className='h-4 w-4' />
                                    Litter Reports
                                </Label>
                                {showLitterReports ? (
                                    <>
                                        <Select value={litterStatusFilter} onValueChange={setLitterStatusFilter}>
                                            <SelectTrigger className='w-36 h-8 text-xs'>
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {litterStatusOptions.map((opt) => (
                                                    <SelectItemAlt key={opt.value} value={opt.value}>
                                                        {opt.label}
                                                    </SelectItemAlt>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <Select value={litterDateFilter} onValueChange={setLitterDateFilter}>
                                            <SelectTrigger className='w-36 h-8 text-xs'>
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {litterDateOptions.map((opt) => (
                                                    <SelectItemAlt key={opt.value} value={opt.value}>
                                                        {opt.label}
                                                    </SelectItemAlt>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </>
                                ) : null}
                            </div>
                        )}

                        <ToggleGroup value={view} onValueChange={setView} type='single' variant='outline'>
                            <ToggleGroupItem
                                value='list'
                                className='data-[state=on]:bg-primary data-[state=on]:text-primary-foreground'
                            >
                                <List />
                            </ToggleGroupItem>
                            <ToggleGroupItem
                                value='map'
                                className='data-[state=on]:bg-primary data-[state=on]:text-primary-foreground'
                            >
                                <Map />
                            </ToggleGroupItem>
                        </ToggleGroup>
                    </div>
                    <div>
                        {(eventsWithAttendance || []).length} events found in{' '}
                        {selectedLocation?.address.municipality || 'your area'}
                    </div>
                    {view === 'map' ? (
                        <>
                            {/* Legend for litter report pin colors */}
                            {showLitterReports ? (
                                <div className='flex flex-wrap items-center gap-4 mb-3 text-sm'>
                                    <span className='font-medium'>Litter Reports:</span>
                                    <div className='flex items-center gap-1.5'>
                                        <div
                                            className='w-3 h-3 rounded-full'
                                            style={{ backgroundColor: litterReportColors.new }}
                                        />
                                        <span>New</span>
                                    </div>
                                    <div className='flex items-center gap-1.5'>
                                        <div
                                            className='w-3 h-3 rounded-full'
                                            style={{ backgroundColor: litterReportColors.assigned }}
                                        />
                                        <span>Assigned</span>
                                    </div>
                                    <div className='flex items-center gap-1.5'>
                                        <div
                                            className='w-3 h-3 rounded-full'
                                            style={{ backgroundColor: litterReportColors.cleaned }}
                                        />
                                        <span>Cleaned</span>
                                    </div>
                                </div>
                            ) : null}
                            <EventsMap
                                events={eventsWithAttendance || []}
                                isUserLoaded={isUserLoaded}
                                currentUser={currentUser}
                                gestureHandling='greedy'
                                defaultCenter={
                                    selectedLocation
                                        ? { lat: selectedLocation.position.lat, lng: selectedLocation.position.lon }
                                        : undefined
                                }
                                defaultZoom={13}
                                litterReports={filteredLitterReports}
                                showLitterReports={showLitterReports}
                                showUserLocation={isUserLoaded}
                            />
                        </>
                    ) : (
                        <EventList
                            events={eventsWithAttendance || []}
                            isUserLoaded={isUserLoaded}
                            currentUser={currentUser}
                        />
                    )}
                </div>
            </div>
        </section>
    );
};
