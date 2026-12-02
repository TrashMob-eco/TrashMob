import { StatsSection } from './stats-section';
import { EventSection } from './event-section';
import { FeaturedCommunitiesSection } from './featured-communities-section';
import { GettingStartSection } from './getting-start-section';
import { HeroSection } from './hero-section';
import { LatestNewsSection } from './latest-news-section';
import { ShutdownNoticeSection } from './shutdown-notice-section';
import { SponsorsSection } from './sponsors-section';
import { WhatIsTrashmobSection } from './whatistrashmob-section';

export const Home = () => {
    return (
        <>
            <ShutdownNoticeSection />
            <HeroSection />
            <WhatIsTrashmobSection />
            <StatsSection />
            <FeaturedCommunitiesSection />
            <LatestNewsSection />
            <EventSection />
            <SponsorsSection />
            <GettingStartSection />
        </>
    );
};
